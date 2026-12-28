import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  buildBrandedEmailTemplate,
  dispatchEmailNotification,
  escapeHtml,
  getMissingEmailConfigVars,
  getPublicEmailNotificationConfig,
  parseEmailList,
  resetNotificationStateForTesting,
  resolveSmtpConfig,
  setEmailTransportForTesting,
  updateEmailNotificationConfig,
  type EmailTransportPayload,
} from '../server/notifications.ts';

const SAVED_ENV = { ...process.env };

beforeEach(() => {
  resetNotificationStateForTesting();
  setEmailTransportForTesting(null);
  delete process.env.SMTP_HOST;
  delete process.env.SMTP_PORT;
  delete process.env.SMTP_SECURE;
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASS;
  delete process.env.RESEND_API_KEY;
  delete process.env.EMAIL_FROM;
  delete process.env.NOTIFICATION_ADMIN_EMAILS;
});

afterEach(() => {
  setEmailTransportForTesting(null);
  for (const key of [
    'SMTP_HOST',
    'SMTP_PORT',
    'SMTP_SECURE',
    'SMTP_USER',
    'SMTP_PASS',
    'RESEND_API_KEY',
    'EMAIL_FROM',
    'NOTIFICATION_ADMIN_EMAILS',
  ]) {
    if (SAVED_ENV[key] === undefined) delete process.env[key];
    else process.env[key] = SAVED_ENV[key];
  }
});

describe('Email-Only Notification System', () => {
  it('escapes HTML safely in branded email templates', () => {
    const xss = '<script>alert("xss")</script> & \'quoted\'';
    assert.equal(escapeHtml(xss), '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &#39;quoted&#39;');
    const tpl = buildBrandedEmailTemplate({
      event: 'CONTACT_SUBMITTED',
      heading: xss,
      intro: 'Test intro with <b>html</b>',
      details: [{ label: 'Sender', value: xss }],
      ctaLabel: 'Open Portal',
      ctaUrl: 'javascript:alert(1)',
    });
    assert.ok(!tpl.html.includes('<script>'));
    assert.ok(tpl.html.includes('&lt;script&gt;'));
    assert.ok(!tpl.html.includes('javascript:alert(1)'));
    assert.ok(tpl.text.includes('CONTACT SUBMITTED'));
  });

  it('validates recipient email lists and rejects malformed addresses', () => {
    const parsed = parseEmailList('Admin@Example.org, invalid-addr, ops@example.org, admin@example.org');
    assert.deepEqual(parsed.valid, ['admin@example.org', 'ops@example.org']);
    assert.deepEqual(parsed.invalid, ['invalid-addr']);
  });

  it('reports SKIPPED_UNCONFIGURED honestly when no email provider env vars are set', async () => {
    const missing = getMissingEmailConfigVars();
    assert.ok(missing.includes('EMAIL_FROM'));
    assert.ok(missing.some((m) => m.includes('SMTP_HOST')));

    await updateEmailNotificationConfig({
      recipientEmails: ['admin@example.org'],
      updatedBy: 'test-suite',
    });

    const entry = await dispatchEmailNotification({
      event: 'AGENT_REGISTERED',
      subject: 'Test Unconfigured',
      summary: 'Agent registered without SMTP',
    });
    assert.equal(entry.channel, 'EMAIL');
    assert.equal(entry.status, 'SKIPPED_UNCONFIGURED');
    assert.ok(entry.error?.includes('EMAIL_FROM'));
  });

  it('sends branded email via transport and records SENT', async () => {
    const sent: EmailTransportPayload[] = [];
    setEmailTransportForTesting(async (payload) => {
      sent.push(payload);
      return { ok: true, provider: 'test-transport', httpStatus: 250 };
    });

    await updateEmailNotificationConfig({
      recipientEmails: ['chief@example.org'],
      updatedBy: 'test-suite',
    });

    const entry = await dispatchEmailNotification({
      event: 'REPORT_VERIFIED',
      subject: 'Election Report Verified',
      summary: 'PU 001 verified',
      recipientEmails: ['agent@example.org'],
      details: [{ label: 'Polling Unit', value: 'PU 001' }],
      dedupeKey: 'report-verified:test-1',
    });

    assert.equal(entry.status, 'SENT');
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].to, ['agent@example.org', 'chief@example.org']);
    assert.ok(sent[0].html.includes('PU 001'));
    assert.ok(sent[0].text.includes('PU 001'));
  });

  it('deduplicates repeated events within the TTL window', async () => {
    let calls = 0;
    setEmailTransportForTesting(async () => {
      calls += 1;
      return { ok: true, provider: 'test-transport', httpStatus: 250 };
    });

    await updateEmailNotificationConfig({
      recipientEmails: ['chief@example.org'],
      updatedBy: 'test-suite',
    });

    const first = await dispatchEmailNotification({
      event: 'EC8A_APPROVED',
      subject: 'Form EC8A Approved',
      summary: 'First notification',
      dedupeKey: 'ec8a:rep-1:APPROVED',
    });
    const second = await dispatchEmailNotification({
      event: 'EC8A_APPROVED',
      subject: 'Form EC8A Approved',
      summary: 'Duplicate notification',
      dedupeKey: 'ec8a:rep-1:APPROVED',
    });

    assert.equal(first.status, 'SENT');
    assert.equal(second.status, 'DEDUPLICATED');
    assert.equal(calls, 1);
  });

  it('handles transport errors gracefully and records FAILED without throwing', async () => {
    setEmailTransportForTesting(async () => {
      throw new Error('SMTP connection timed out');
    });

    await updateEmailNotificationConfig({
      recipientEmails: ['chief@example.org'],
      updatedBy: 'test-suite',
    });

    const entry = await dispatchEmailNotification({
      event: 'SECURITY_ALERT',
      subject: 'Security Alert',
      summary: 'Emergency lockdown toggled',
    });

    assert.equal(entry.status, 'FAILED');
    assert.ok(entry.error?.includes('SMTP connection timed out'));
  });

  it('validates SMTP_HOST hostname and reports missing SMTP_USER clearly', () => {
    process.env.SMTP_HOST = 'someone@example.org';
    process.env.SMTP_PORT = '587';
    process.env.SMTP_PASS = 'placeholder-pass';
    const missing = getMissingEmailConfigVars();
    assert.ok(missing.some((m) => m.includes('SMTP_HOST')));
    assert.ok(missing.includes('SMTP_USER'));
    assert.ok(missing.includes('EMAIL_FROM'));

    process.env.SMTP_HOST = 'smtp.gmail.com';
    process.env.SMTP_USER = 'portal@example.org';
    assert.deepEqual(getMissingEmailConfigVars(), []);
  });

  it('sanitizes quotes, schemes, port suffixes, and zero-width spaces in SMTP_HOST', () => {
    // Quoted host
    process.env.SMTP_HOST = '"smtp.gmail.com"';
    process.env.SMTP_USER = 'user@gmail.com';
    process.env.SMTP_PASS = 'abcd efgh ijkl mnop';
    assert.deepEqual(getMissingEmailConfigVars(), []);

    // Host with protocol and port
    process.env.SMTP_HOST = 'smtp://smtp.gmail.com:587/';
    assert.deepEqual(getMissingEmailConfigVars(), []);

    // Host with unicode zero-width spaces
    process.env.SMTP_HOST = '\u200Bsmtp.gmail.com\uFEFF';
    assert.deepEqual(getMissingEmailConfigVars(), []);

    // Email domain entered as host
    process.env.SMTP_HOST = 'gmail.com';
    assert.deepEqual(getMissingEmailConfigVars(), []);

    // Auto-inference from Gmail user when host is unset
    delete process.env.SMTP_HOST;
    process.env.SMTP_USER = 'candidate@gmail.com';
    process.env.SMTP_PASS = '1234567890123456';
    assert.deepEqual(getMissingEmailConfigVars(), []);
  });

  it('normalizes 16-character Google App Passwords by removing grouping spaces', () => {
    process.env.SMTP_HOST = 'smtp.gmail.com';
    process.env.SMTP_USER = 'portal@gmail.com';
    process.env.SMTP_PASS = 'abcd efgh ijkl mnop';
    const cfg = resolveSmtpConfig();
    assert.equal(cfg.pass, 'abcdefghijklmnop');
    assert.equal(cfg.diagnostics.passLength, 16);
    assert.equal(cfg.diagnostics.isAppPasswordFormat, true);
  });

  it('supports SMTP environment variable aliases and never exposes raw secrets in diagnostics', () => {
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;

    process.env.SMTP_SERVER = 'smtp.gmail.com';
    process.env.SMTP_USERNAME = 'danmaje@gmail.com';
    process.env.SMTP_PASSWORD = 'supersecretapppassword';
    process.env.EMAIL_FROM = 'Danmaje Portal <danmaje@gmail.com>';

    const pub = getPublicEmailNotificationConfig();
    assert.equal(pub.emailConfigured, true);
    assert.equal(pub.emailProvider, 'smtp');
    assert.ok(pub.diagnostics);
    assert.equal(pub.diagnostics.smtp.hostResolved, 'smtp.gmail.com');
    assert.equal(pub.diagnostics.smtp.userDomain, 'gmail.com');
    assert.equal(pub.diagnostics.smtp.passConfigured, true);
    assert.equal(pub.diagnostics.smtp.passLength, 22);

    // Ensure raw password is NEVER leaked in serialized diagnostics
    const jsonStr = JSON.stringify(pub);
    assert.ok(!jsonStr.includes('supersecretapppassword'), 'Password must never appear in public config JSON');
    assert.ok(!jsonStr.includes('danmaje@gmail.com'), 'Raw user email should be masked in sender headers');
    delete process.env.SMTP_SERVER;
    delete process.env.SMTP_USERNAME;
    delete process.env.SMTP_PASSWORD;
  });

  it('matches env var keys with trailing whitespace, zero-width chars, or lowercase and reports key names safely', () => {
    process.env['SMTP_HOST '] = 'smtp.gmail.com';
    process.env['smtp_user'] = 'portal@gmail.com';
    process.env['\u200BSMTP_PASS'] = 'abcd efgh ijkl mnop';
    process.env.VERCEL_ENV = 'production';
    process.env.VERCEL_GIT_REPO_SLUG = 'danmajen-yabo';
    process.env.VERCEL_GIT_COMMIT_SHA = 'abcdef1234567890';

    try {
      const pub = getPublicEmailNotificationConfig();
      assert.equal(pub.emailConfigured, true);
      assert.equal(pub.emailProvider, 'smtp');
      assert.equal(pub.diagnostics.smtp.matchedKeys.host, 'SMTP_HOST ');
      assert.equal(pub.diagnostics.smtp.matchedKeys.user, 'smtp_user');
      assert.equal(pub.diagnostics.smtp.matchedKeys.pass, '\u200BSMTP_PASS');
      assert.equal(pub.diagnostics.exactKeyPresence.SMTP_HOST, 'missing');
      assert.ok(pub.diagnostics.detectedMailEnvKeys.some((k) => k.key === 'SMTP_HOST ' && k.status === 'non-empty'));
      assert.equal(pub.diagnostics.runtimeEnvironment.vercelEnv, 'production');
      assert.equal(pub.diagnostics.runtimeEnvironment.gitRepoSlug, 'danmajen-yabo');
      assert.equal(pub.diagnostics.runtimeEnvironment.gitCommitShort, 'abcdef1');
      const jsonStr = JSON.stringify(pub);
      assert.ok(!jsonStr.includes('abcd efgh ijkl mnop'), 'Raw password must never be leaked');
      assert.ok(!jsonStr.includes('portal@gmail.com'), 'Raw user email must never be leaked');
    } finally {
      delete process.env['SMTP_HOST '];
      delete process.env['smtp_user'];
      delete process.env['\u200BSMTP_PASS'];
      if (SAVED_ENV.VERCEL_ENV === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = SAVED_ENV.VERCEL_ENV;
      delete process.env.VERCEL_GIT_REPO_SLUG;
      delete process.env.VERCEL_GIT_COMMIT_SHA;
    }
  });

  it('removes legacy webhook, Termii, and Twilio delivery code from notification modules', () => {
    const forbidden = /TERMII_API_KEY|TWILIO_ACCOUNT_SID|TWILIO_AUTH_TOKEN|NOTIFICATION_WEBHOOK_URL|sendSignedWebhook|sendSmsMessage/;
    for (const file of [
      '.env.example',
      'server/notifications.ts',
      'server/app.ts',
      'server/election.ts',
      'src/utils/apiSync.ts',
      'src/components/CybersecurityTab.tsx',
    ]) {
      const content = fs.readFileSync(file, 'utf-8');
      assert.ok(!forbidden.test(content), `Legacy webhook/SMS reference found in ${file}`);
    }
  });
});
