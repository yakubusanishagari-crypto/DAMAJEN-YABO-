import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildAgentIdCardPdf, buildElectionAnalyticsPdf } from '../server/pdfGenerator.ts';
import {
  generateApplicationSlipPdf,
  generateElectionCollationCertificatePdf,
  generateLegislativeRecordPdf,
  generateOfferLetterPdf,
  generateParliamentaryGazettePdf,
  generateRepresentativeBioPdf,
} from '../src/utils/clientPdfGenerator.ts';
import { OFFICIAL_WARDS_CATALOG } from '../shared/constituency.ts';

describe('Archival PDF Templates Suite (Server + Client)', () => {
  test('buildAgentIdCardPdf generates 2-page CR80 PDF with serif/mono typography and zero URL text leakage', () => {
    const crestPath = path.join(process.cwd(), 'public', 'official_logo.png');
    const crestBuf = fs.existsSync(crestPath) ? fs.readFileSync(crestPath) : undefined;

    const pdf = buildAgentIdCardPdf({
      cardNumber: 'DAN-YAB-900123',
      fullName: 'Alhaji Bello Sani Yabo',
      gender: 'Male',
      phone: '+2348031112233',
      partyName: 'APC',
      designation: 'Polling Unit Agent',
      localGovernment: 'Yabo',
      ward: 'Yabo A',
      pollingUnitName: 'Primary School Yabo',
      pollingUnitCode: '34/22/01/001',
      verificationStatus: 'APPROVED',
      issueDate: '2026-12-31',
      expiryDate: '31 Dec 2027',
      verificationUrl: 'https://portal.example.org/?verify_agent=ag_1&token=tok_1',
      officialCrestBuffer: crestBuf,
    });

    const txt = pdf.toString('latin1');
    assert.ok(txt.startsWith('%PDF-1.4'));
    assert.ok(txt.trimEnd().endsWith('%%EOF'));
    assert.ok(txt.includes('/Count 2'));
    assert.ok(txt.includes('/BaseFont /Times-Bold'));
    assert.ok(txt.includes('/BaseFont /Courier-Bold'));
    assert.ok(txt.includes('W\nn\n'));
    assert.ok(txt.includes('DAN-YAB-900123'));
    assert.strictEqual(txt.includes('https://'), false);
    assert.strictEqual(txt.includes('http://'), false);
    assert.strictEqual(txt.includes('verify_agent='), false);
  });

  test('buildElectionAnalyticsPdf generates paginated multi-page A4 executive report with Page X of Y footers', () => {
    const crestPath = path.join(process.cwd(), 'public', 'official_logo.png');
    const crestBuf = fs.existsSync(crestPath) ? fs.readFileSync(crestPath) : undefined;

    const reports = Array.from({ length: 34 }, (_, idx) => ({
      pollingUnitName: `Yabo Central School Unit ${idx + 1}`,
      pollingUnitCode: `34/22/01/${String(idx + 1).padStart(3, '0')}`,
      ward: 'Yabo A',
      localGovernment: idx % 2 === 0 ? 'Yabo' : 'Shagari',
      danmajeVotes: 240 + idx,
      opponentVotes: 110 + (idx % 15),
      totalValidVotes: 360 + idx,
      verificationStatus: idx % 3 === 0 ? 'VERIFIED' : 'PENDING',
    }));

    const pdf = buildElectionAnalyticsPdf({
      generatedAt: '31 Dec 2026, 09:30 WAT',
      electionTitle: 'Yabo / Shagari House of Representatives Election',
      totalAssignedPUs: 263,
      totalReportsReceived: 34,
      verifiedReportsCount: 12,
      pendingReportsCount: 22,
      rejectedReportsCount: 0,
      reportedIncidentsCount: 2,
      coveragePercentage: 13,
      totalRegisteredVoters: 48200,
      totalAccreditedVoters: 21450,
      totalValidVotes: 20900,
      totalInvalidVotes: 550,
      voterTurnoutPct: '44.5',
      danmajeVotes: 12800,
      opponentVotes: 6900,
      otherVotes: 1200,
      officialCrestBuffer: crestBuf,
      reports,
    });

    const txt = pdf.toString('latin1');
    assert.ok(txt.startsWith('%PDF-1.4'));
    assert.ok(txt.trimEnd().endsWith('%%EOF'));
    assert.ok(txt.includes('/Count 2') || txt.includes('/Count 3'));
    assert.ok(txt.includes('Page 1 of '));
    assert.ok(txt.includes('Page 2 of '));
    assert.ok(txt.includes('CENTRAL COLLATION SECRETARIAT CERTIFICATION'));
    if (crestBuf) {
      assert.ok(txt.includes('/Subtype /Image'));
    }
  });

  test('Client PDF generators produce valid %PDF-1.4 binaries for Slip, Offer Letter, Gazette, and Collation Certificate', async () => {
    const slipBytes = await generateApplicationSlipPdf({
      id: 'app_101',
      referenceNumber: 'DAN-EMP-2026-8812',
      programTitle: 'Solar Agricultural Irrigation Grant',
      programCategory: 'Agriculture',
      applicantName: 'Amina Abdullahi Shagari',
      nin: '12345678901',
      phone: '+2348035550199',
      email: 'amina@example.org',
      lga: 'Shagari',
      wardOrTown: 'Shagari Central',
      date: '2026-12-31',
      submissionTime: '10:05 WAT',
      status: 'APPROVED',
      highestEducation: 'ND Agriculture',
      employmentStatus: 'Smallholder Farmer',
      qualifications: 'Dry-Season Farming',
      statement: 'Seeking solar irrigation support to expand cooperative millet & onion farming.',
      isPetition: false,
    });
    const slipTxt = Buffer.from(slipBytes).toString('latin1');
    assert.ok(slipTxt.startsWith('%PDF-1.4'));
    assert.ok(slipTxt.trimEnd().endsWith('%%EOF'));
    assert.ok(slipTxt.includes('DAN-EMP-2026-8812'));
    assert.ok(slipTxt.includes('/Times-Bold'));

    const offerBytes = await generateOfferLetterPdf({
      id: 'app_101',
      referenceNumber: 'DAN-EMP-2026-8812',
      programTitle: 'Solar Agricultural Irrigation Grant',
      programCategory: 'Agriculture',
      applicantName: 'Amina Abdullahi Shagari',
      lga: 'Shagari',
      wardOrTown: 'Shagari Central',
      date: '2026-12-31',
      grantPackageDescription: '1x Solar Pumping Unit + ₦50,000 Agricultural Seed Fund',
    });
    const offerTxt = Buffer.from(offerBytes).toString('latin1');
    assert.ok(offerTxt.startsWith('%PDF-1.4'));
    assert.ok(offerTxt.trimEnd().endsWith('%%EOF'));
    assert.ok(offerTxt.includes('NGN 50,000'));
    assert.ok(offerTxt.includes('OFFICIALLY APPROVED & CERTIFIED'));

    const gazetteBytes = await generateParliamentaryGazettePdf({
      generatedDate: '31 Dec 2026',
      legislative: Array.from({ length: 18 }, (_, i) => ({
        title: `Yabo/Shagari Rural Infrastructure Bill No. ${i + 1}`,
        category: 'Bill',
        status: 'Passed Second Reading',
        date: '2026-11-12',
      })),
      projects: Array.from({ length: 15 }, (_, i) => ({
        title: `Solar Borehole Project Lot ${i + 1}`,
        category: 'Water & Sanitation',
        location: i % 2 === 0 ? 'Yabo Town' : 'Shagari Ward',
        status: 'Completed',
      })),
      programs: [
        {
          title: 'Women Micro-Enterprise Seed Fund',
          category: 'Small Business Grant',
          targetBeneficiaries: '250 Constituents',
          status: 'Active',
        },
      ],
    });
    const gazetteTxt = Buffer.from(gazetteBytes).toString('latin1');
    assert.ok(gazetteTxt.startsWith('%PDF-1.4'));
    assert.ok(gazetteTxt.trimEnd().endsWith('%%EOF'));
    assert.ok(gazetteTxt.includes('Page 1 of 2') || gazetteTxt.includes('Page 2 of '));
    assert.ok(gazetteTxt.includes('CERTIFIED TRUE COPY'));

    const collationBytes = await generateElectionCollationCertificatePdf({
      generatedAt: '31 Dec 2026, 11:00 WAT',
      totalCollated: 25,
      totalAssigned: 263,
      totalRegisteredVoters: 32000,
      totalAccreditedVoters: 18400,
      totalValidVotes: 18100,
      danmajeVotes: 11900,
      opponentVotes: 6200,
      netMargin: 5700,
      reports: Array.from({ length: 25 }, (_, i) => ({
        pollingUnitCode: `34/22/01/${String(i + 1).padStart(3, '0')}`,
        pollingUnitName: `Primary School Unit ${i + 1}`,
        ward: 'Yabo A',
        localGovernment: 'Yabo',
        agentName: `Agent ${i + 1}`,
        phone: '+2348030000001',
        accredited: 420,
        registered: 800,
        danmajeVotes: 310,
        opponentVotes: 105,
        remarks: 'Peaceful voting observed',
      })),
    });
    const collationTxt = Buffer.from(collationBytes).toString('latin1');
    assert.ok(collationTxt.startsWith('%PDF-1.4'));
    assert.ok(collationTxt.trimEnd().endsWith('%%EOF'));
    assert.ok(collationTxt.includes('Page 1 of 2') || collationTxt.includes('Page 2 of '));
    assert.ok(collationTxt.includes('+5,700 Votes'));

    const legRecordBytes = await generateLegislativeRecordPdf({
      id: 'leg-bill-2026-01',
      title: 'Federal College of Agricultural Mechanization Yabo (Establishment) Bill',
      category: 'Bill',
      status: 'Passed',
      date: '2026-10-14',
      description: 'An Act to establish the Federal College of Agricultural Mechanization in Yabo to advance mechanized agriculture and youth agritech training.',
      source: 'Votes & Proceedings, House of Representatives',
      coSponsors: ['Hon. Aminu Sani', 'Hon. Kabiru Ibrahim'],
    });
    const legRecordTxt = Buffer.from(legRecordBytes).toString('latin1');
    assert.ok(legRecordTxt.startsWith('%PDF-1.4'));
    assert.ok(legRecordTxt.trimEnd().endsWith('%%EOF'));
    assert.ok(legRecordTxt.includes('CERTIFIED LEGISLATIVE EXTRACT'));
    assert.ok(legRecordTxt.includes('LEG-BILL-2026-01'));

    const pressBioBytes = await generateRepresentativeBioPdf({
      generatedDate: '31 Dec 2026',
      projectsCount: 24,
      billsCount: 9,
    });
    const pressBioTxt = Buffer.from(pressBioBytes).toString('latin1');
    assert.ok(pressBioTxt.startsWith('%PDF-1.4'));
    assert.ok(pressBioTxt.trimEnd().endsWith('%%EOF'));
    assert.ok(pressBioTxt.includes('OFFICIAL PRESS PROFILE & PARLIAMENTARY FACT SHEET'));
    assert.ok(pressBioTxt.includes('African Democratic Congress \\(ADC\\)'));
    assert.ok(pressBioTxt.includes('CHAPTER 01: EARLY LIFE'));
    assert.ok(pressBioTxt.includes('CHAPTER 05: FIVE STRATEGIC PILLARS'));
    assert.ok(pressBioTxt.includes('CHAPTER 07: CONSTITUENCY LIAISON DESKS'));
    assert.ok(pressBioTxt.includes('Page 1 of ') && pressBioTxt.includes('Page 2 of '));
    assert.strictEqual(OFFICIAL_WARDS_CATALOG.length, 20);
  });
});
