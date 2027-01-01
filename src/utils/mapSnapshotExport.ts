import L from 'leaflet';

export interface SnapshotPlotPoint {
  code: string;
  name: string;
  latitude: number;
  longitude: number;
  color: string;
  verified: boolean;
  critical: boolean;
}

export interface SnapshotExportOptions {
  map: L.Map;
  mapContainer: HTMLElement;
  title: string;
  layerLabel: string;
  points: SnapshotPlotPoint[];
  measureLine?: Array<[number, number]>;
  statsSummary: string;
}

/**
 * Exports a briefing PNG snapshot of the current map viewport, compositing loaded map tiles
 * (when CORS permits) alongside plotted Polling Unit coordinates, measurement lines, North indicator,
 * and authoritative database statistics. Falls back cleanly to a coordinate graticule when third-party
 * tile servers disallow canvas pixel readback.
 */
export async function exportMapSnapshotPng(opts: SnapshotExportOptions): Promise<void> {
  const { map, mapContainer, title, layerLabel, points, measureLine, statsSummary } = opts;
  const rect = mapContainer.getBoundingClientRect();
  const mapW = Math.max(800, Math.round(rect.width));
  const mapH = Math.max(460, Math.round(rect.height));
  const headerH = 68;
  const footerH = 44;

  const canvas = document.createElement('canvas');
  canvas.width = mapW;
  canvas.height = mapH + headerH + footerH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable for map snapshot.');

  // Background
  ctx.fillStyle = '#09291F';
  ctx.fillRect(0, 0, canvas.width, headerH);

  // Header text
  ctx.fillStyle = '#FAF9F5';
  ctx.font = 'bold 18px Manrope, Plus Jakarta Sans, sans-serif';
  ctx.fillText(title, 20, 30);

  ctx.fillStyle = '#C6A15B';
  ctx.font = '600 12px Plus Jakarta Sans, sans-serif';
  ctx.fillText(`Layer: ${layerLabel}  ·  ${statsSummary}`, 20, 52);

  // Map viewport backdrop
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, headerH, mapW, mapH);
  ctx.clip();

  ctx.fillStyle = '#13241D';
  ctx.fillRect(0, headerH, mapW, mapH);

  // Attempt to composite loaded Leaflet tiles
  const containerRect = mapContainer.getBoundingClientRect();
  const scaleX = mapW / Math.max(1, containerRect.width);
  const scaleY = mapH / Math.max(1, containerRect.height);

  const tiles = Array.from(mapContainer.querySelectorAll<HTMLImageElement>('img.leaflet-tile'));
  let drewTiles = 0;

  for (const tileImg of tiles) {
    if (!tileImg.complete || tileImg.naturalWidth === 0) continue;
    const tRect = tileImg.getBoundingClientRect();
    const dx = (tRect.left - containerRect.left) * scaleX;
    const dy = headerH + (tRect.top - containerRect.top) * scaleY;
    const dw = tRect.width * scaleX;
    const dh = tRect.height * scaleY;
    try {
      // Test draw on tiny scratch canvas so tainted cross-origin tile never poisons main canvas
      const scratch = document.createElement('canvas');
      scratch.width = 4;
      scratch.height = 4;
      const sctx = scratch.getContext('2d');
      if (sctx) {
        sctx.drawImage(tileImg, 0, 0, 4, 4);
        sctx.getImageData(0, 0, 1, 1);
      }
      ctx.drawImage(tileImg, dx, dy, dw, dh);
      drewTiles += 1;
    } catch {
      // Tile server blocked anonymous canvas readback; fall through to graticule if zero tiles drawn
    }
  }

  // Draw crisp GIS graticule if third-party tiles disallowed pixel readback
  if (drewTiles === 0) {
    ctx.strokeStyle = 'rgba(198, 161, 91, 0.16)';
    ctx.lineWidth = 1;
    for (let x = 0; x < mapW; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, headerH);
      ctx.lineTo(x, headerH + mapH);
      ctx.stroke();
    }
    for (let y = headerH; y < headerH + mapH; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(mapW, y);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(250, 249, 245, 0.55)';
    ctx.font = '600 11px JetBrains Mono, monospace';
    ctx.fillText('GIS VECTOR BRIEFING OVERLAY (TILE PIXEL READBACK RESTRICTED BY PROVIDER)', 20, headerH + 24);
  }

  // Draw geodesic measurement line if present
  if (measureLine && measureLine.length >= 2) {
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 3;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    measureLine.forEach(([lat, lng], idx) => {
      const pt = map.latLngToContainerPoint([lat, lng]);
      const px = pt.x * scaleX;
      const py = headerH + pt.y * scaleY;
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Plot visible polling units accurately at container coordinates
  for (const ptItem of points) {
    const pt = map.latLngToContainerPoint([ptItem.latitude, ptItem.longitude]);
    const px = pt.x * scaleX;
    const py = headerH + pt.y * scaleY;
    if (px < -15 || px > mapW + 15 || py < headerH - 15 || py > headerH + mapH + 15) continue;

    if (!ptItem.verified) {
      ctx.beginPath();
      ctx.arc(px, py, 10, 0, Math.PI * 2);
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 2;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.beginPath();
    ctx.arc(px, py, ptItem.critical ? 8 : 6.5, 0, Math.PI * 2);
    ctx.fillStyle = ptItem.color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#FFFFFF';
    ctx.stroke();
  }

  // Draw North Arrow badge in top-right of map area
  const compassX = mapW - 44;
  const compassY = headerH + 44;
  ctx.fillStyle = 'rgba(9, 41, 31, 0.85)';
  ctx.beginPath();
  ctx.arc(compassX, compassY, 22, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(198, 161, 91, 0.7)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#C6A15B';
  ctx.beginPath();
  ctx.moveTo(compassX, compassY - 13);
  ctx.lineTo(compassX - 5, compassY + 2);
  ctx.lineTo(compassX + 5, compassY + 2);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 10px JetBrains Mono, monospace';
  ctx.textAlign = 'center';
  ctx.fillText('N', compassX, compassY + 14);
  ctx.textAlign = 'left';

  ctx.restore();

  // Footer
  const footerY = headerH + mapH;
  ctx.fillStyle = '#FAF9F5';
  ctx.fillRect(0, footerY, mapW, footerH);
  ctx.strokeStyle = '#E5E7EB';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, footerY);
  ctx.lineTo(mapW, footerY);
  ctx.stroke();

  const bounds = map.getBounds();
  ctx.fillStyle = '#334155';
  ctx.font = '600 11px JetBrains Mono, monospace';
  ctx.fillText(
    `Extent: ${bounds.getSouth().toFixed(4)}°N–${bounds.getNorth().toFixed(4)}°N, ${bounds.getWest().toFixed(4)}°E–${bounds.getEast().toFixed(4)}°E  |  Zoom Z${map.getZoom()}`,
    20,
    footerY + 26
  );
  ctx.textAlign = 'right';
  ctx.fillStyle = '#64748B';
  ctx.fillText(`Captured ${new Date().toLocaleString()}`, mapW - 20, footerY + 26);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Unable to encode map snapshot image.');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `yabo-shagari-gis-snapshot-${new Date().toISOString().slice(0, 10)}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
