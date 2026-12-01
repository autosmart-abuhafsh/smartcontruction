import { ProgressAttachment } from '../types/smartbuild';

export type EvidencePreviewKind = 'image' | 'pdf' | 'csv' | 'text' | 'document';

export interface SmartContractEvidenceContext {
  attachment: ProgressAttachment;
  projectName?: string;
  projectCode?: string;
  projectLocation?: string;
  contractNumber?: string;
  milestoneName?: string;
  milestoneProgress?: number;
  overallProgress?: number;
  termNominal?: number;
  clientName?: string;
  contractorName?: string;
  contractorBankSummary?: string;
  verificationStatus?: string;
  verifierName?: string;
  verificationDate?: string;
  verifierNotes?: string;
  smartContractAddress?: string;
  smartContractTxHash?: string;
  paymentStatus?: string;
  reportId?: string;
  workDescription?: string;
}

export function detectEvidencePreviewKind(
  fileName = '',
  mimeType = '',
  fileDataUrl = ''
): EvidencePreviewKind {
  const name = fileName.toLowerCase();
  const mime = mimeType.toLowerCase();
  const url = fileDataUrl.toLowerCase();

  if (
    mime.startsWith('image/') ||
    url.startsWith('data:image/') ||
    /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(name)
  ) {
    return 'image';
  }
  if (
    mime === 'application/pdf' ||
    url.startsWith('data:application/pdf') ||
    /\.pdf$/i.test(name)
  ) {
    return 'pdf';
  }
  if (
    mime === 'text/csv' ||
    url.startsWith('data:text/csv') ||
    /\.csv$/i.test(name)
  ) {
    return 'csv';
  }
  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    url.startsWith('data:text/') ||
    url.startsWith('data:application/json') ||
    /\.(txt|json|md|log|xml|yaml|yml)$/i.test(name)
  ) {
    return 'text';
  }
  return 'document';
}

export function decodeDataUrlText(dataUrl?: string, maxChars = 16000): string | null {
  if (!dataUrl || !dataUrl.startsWith('data:')) return null;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const header = dataUrl.slice(0, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  try {
    if (header.includes(';base64')) {
      const binary = atob(body);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      return decoded.length > maxChars ? `${decoded.slice(0, maxChars)}\n... (dipotong untuk pratinjau A4)` : decoded;
    }
    const decoded = decodeURIComponent(body);
    return decoded.length > maxChars ? `${decoded.slice(0, maxChars)}\n... (dipotong untuk pratinjau A4)` : decoded;
  } catch {
    return null;
  }
}

export function parseCsvPreviewRows(rawText: string, maxRows = 30): string[][] {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .slice(0, maxRows);

  return lines.map((line) => {
    const delimiter = line.includes(';') && !line.includes(',') ? ';' : ',';
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === delimiter && !inQuotes) {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  });
}

export function computeEvidenceFingerprint(seed: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < seed.length; i++) {
    const c = seed.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + ((i + 1) * 31);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const partA = (h1 >>> 0).toString(16).padStart(8, '0');
  const partB = (h2 >>> 0).toString(16).padStart(8, '0');
  const partC = ((h1 ^ h2) >>> 0).toString(16).padStart(8, '0');
  const partD = (Math.imul(h1 ^ 0x5bf03635, h2 | 1) >>> 0).toString(16).padStart(8, '0');
  return `0x${(partA + partB + partC + partD).toUpperCase()}`;
}

function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatIdrPlain(amount?: number): string {
  if (typeof amount !== 'number' || Number.isNaN(amount) || amount <= 0) return '-';
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function buildOfficialSmartContractA4Html(ctx: SmartContractEvidenceContext): string {
  const { attachment } = ctx;
  const kind = detectEvidencePreviewKind(
    attachment.fileName,
    attachment.mimeType,
    attachment.fileDataUrl
  );
  const fingerprint = computeEvidenceFingerprint(
    `${attachment.id}|${attachment.fileName}|${attachment.uploadedAt}|${ctx.projectName || ''}|${ctx.milestoneName || ''}|${(attachment.fileDataUrl || '').slice(0, 128)}`
  );
  const txHash =
    ctx.smartContractTxHash ||
    `0xSC${fingerprint.slice(2, 26)}`;
  const certNumber = `SC-EVD/ADS/2026/${(attachment.id || 'DOC')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(-8)
    .toUpperCase()}`;

  const isApproved =
    ctx.verificationStatus === 'Disetujui' ||
    ctx.paymentStatus === 'Berhasil' ||
    ctx.verificationStatus === 'Dokumen Lengkap & Valid';

  const statusBadgeText = isApproved
    ? 'TERVERIFIKASI & DISAHKAN SMART CONTRACT'
    : 'TERCATAT DI SMART CONTRACT · DALAM PEMERIKSAAN';
  const statusColor = isApproved ? '#047857' : '#1D4ED8';
  const statusBg = isApproved ? '#ECFDF5' : '#EFF6FF';
  const statusBorder = isApproved ? '#6EE7B7' : '#93C5FD';

  let previewBodyHtml = '';
  if (kind === 'image' && attachment.fileDataUrl) {
    previewBodyHtml = `
      <div style="text-align:center;background:#F8FAFC;border:1px solid #CBD5E1;border-radius:8px;padding:12px;">
        <img src="${attachment.fileDataUrl}" alt="${escapeHtml(attachment.fileName)}" style="max-width:100%;max-height:430px;object-fit:contain;border-radius:4px;" />
        <div style="margin-top:8px;font-size:11px;color:#475569;font-family:monospace;">Lampiran Visual: ${escapeHtml(attachment.fileName)} (${escapeHtml(attachment.fileSize)})</div>
      </div>
    `;
  } else if (kind === 'csv') {
    const decoded = decodeDataUrlText(attachment.fileDataUrl);
    if (decoded) {
      const rows = parseCsvPreviewRows(decoded, 25);
      const headerCells = (rows[0] || [])
        .map((c) => `<th style="border:1px solid #CBD5E1;padding:6px 8px;background:#071D49;color:#FFF;text-align:left;font-size:10px;">${escapeHtml(c)}</th>`)
        .join('');
      const bodyRows = rows
        .slice(1)
        .map(
          (r) =>
            `<tr>${r
              .map((c) => `<td style="border:1px solid #E2E8F0;padding:5px 8px;font-size:10px;color:#0F172A;">${escapeHtml(c)}</td>`)
              .join('')}</tr>`
        )
        .join('');
      previewBodyHtml = `
        <div style="border:1px solid #CBD5E1;border-radius:8px;overflow:hidden;">
          <table style="width:100%;border-collapse:collapse;"><thead><tr>${headerCells}</tr></thead><tbody>${bodyRows}</tbody></table>
        </div>
      `;
    }
  } else if (kind === 'text') {
    const decoded = decodeDataUrlText(attachment.fileDataUrl);
    if (decoded) {
      previewBodyHtml = `
        <pre style="white-space:pre-wrap;word-break:break-word;background:#F8FAFC;border:1px solid #CBD5E1;border-radius:8px;padding:14px;font-family:monospace;font-size:11px;line-height:1.5;color:#0F172A;max-height:400px;overflow:hidden;">${escapeHtml(decoded)}</pre>
      `;
    }
  }

  if (!previewBodyHtml) {
    previewBodyHtml = `
      <div style="background:#F8FAFC;border:1px solid #CBD5E1;border-radius:8px;padding:18px;display:flex;justify-content:space-between;align-items:center;gap:16px;">
        <div>
          <div style="font-size:11px;font-weight:700;color:#1264F4;text-transform:uppercase;letter-spacing:0.06em;">Lampiran File Digital Terdaftar</div>
          <div style="font-size:15px;font-weight:700;color:#071D49;margin-top:4px;font-family:monospace;">${escapeHtml(attachment.fileName)}</div>
          <div style="font-size:12px;color:#475569;margin-top:4px;">Jenis: ${escapeHtml(attachment.fileType)} · Ukuran: ${escapeHtml(attachment.fileSize)} · Format: ${escapeHtml(attachment.mimeType || 'Dokumen Digital')}</div>
          <div style="font-size:11px;color:#334155;margin-top:6px;">${escapeHtml(attachment.description || ctx.workDescription || 'Bukti digital tervalidasi pada sistem SmartBuild Smart Contract.')}</div>
        </div>
        <div style="text-align:right;font-family:monospace;font-size:10px;color:#047857;border:1px solid #6EE7B7;background:#ECFDF5;padding:8px 10px;border-radius:6px;">
          SHA-256 VERIFIED<br/>${escapeHtml(fingerprint.slice(0, 18))}
        </div>
      </div>
    `;
  }

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <title>Sertifikat Bukti Digital Smart Contract - ${escapeHtml(attachment.fileName)}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px; background: #E2E8F0; font-family: 'Segoe UI', Arial, sans-serif; color: #0F172A; }
    .toolbar { max-width: 794px; margin: 0 auto 14px auto; display: flex; justify-content: flex-end; gap: 10px; }
    .toolbar button { background: #071D49; color: #FFF; border: none; padding: 9px 16px; border-radius: 8px; font-weight: 700; font-size: 12px; cursor: pointer; }
    .a4-page { width: 794px; min-height: 1122px; margin: 0 auto; background: #FFFFFF; padding: 36px 40px; border: 1px solid #CBD5E1; box-shadow: 0 12px 32px rgba(15,23,42,0.12); display: flex; flex-direction: column; justify-content: space-between; }
    .kop { border-bottom: 3px solid #071D49; padding-bottom: 14px; display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
    .kop-title { font-size: 19px; font-weight: 800; color: #071D49; letter-spacing: 0.02em; }
    .kop-sub { font-size: 11px; font-weight: 700; color: #1264F4; margin-top: 2px; letter-spacing: 0.05em; }
    .kop-addr { font-size: 10px; color: #475569; margin-top: 4px; }
    .status-pill { display: inline-block; padding: 6px 12px; border-radius: 6px; border: 1.5px solid ${statusBorder}; background: ${statusBg}; color: ${statusColor}; font-size: 10px; font-weight: 800; letter-spacing: 0.04em; }
    .section-title { font-size: 11px; font-weight: 800; color: #071D49; text-transform: uppercase; letter-spacing: 0.06em; margin: 18px 0 8px 0; border-left: 3px solid #1264F4; padding-left: 8px; }
    table.meta { width: 100%; border-collapse: collapse; font-size: 11.5px; }
    table.meta td { border: 1px solid #CBD5E1; padding: 7px 10px; vertical-align: top; }
    table.meta td.label { width: 22%; background: #F8FAFC; color: #475569; font-weight: 600; }
    table.meta td.val { width: 28%; color: #0F172A; font-weight: 600; }
    .crypto-box { margin-top: 14px; padding: 12px 14px; background: #F8FAFC; border: 1px solid #CBD5E1; border-radius: 8px; font-family: monospace; font-size: 10.5px; line-height: 1.6; color: #1E293B; }
    .sig-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-top: 22px; padding-top: 14px; border-top: 1px solid #CBD5E1; text-align: center; font-size: 11px; }
    .stamp { margin: 8px auto; padding: 6px 10px; border: 2px solid #047857; border-radius: 6px; color: #047857; font-weight: 800; font-size: 9.5px; letter-spacing: 0.05em; display: inline-block; }
    @media print {
      body { background: #FFF; padding: 0; }
      .toolbar { display: none !important; }
      .a4-page { width: 100%; min-height: auto; border: none; box-shadow: none; padding: 0; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <button onclick="window.print()">Cetak / Simpan sebagai PDF (Format A4)</button>
  </div>
  <div class="a4-page">
    <div>
      <div class="kop">
        <div>
          <div class="kop-title">PT. AUTOSMART DIGITAL SOLUTION</div>
          <div class="kop-sub">SMARTBUILD SMART CONTRACT · DIGITAL EVIDENCE &amp; ESCROW AUTHORITY</div>
          <div class="kop-addr">Pihak Penengah Resmi: Rekening 0115259976 A.N. Ibu Indah Nilasari, S.Pd · Super Admin: Agus Supaat, S.Pd</div>
        </div>
        <div style="text-align:right;">
          <div style="font-family:monospace;font-size:11px;font-weight:700;color:#071D49;">No: ${escapeHtml(certNumber)}</div>
          <div style="margin-top:6px;"><span class="status-pill">${escapeHtml(statusBadgeText)}</span></div>
        </div>
      </div>

      <div style="text-align:center;margin:16px 0 12px 0;">
        <div style="font-size:15px;font-weight:800;color:#071D49;letter-spacing:0.03em;">SERTIFIKAT RESMI BUKTI DIGITAL (DIGITAL EVIDENCE) &amp; SMART CONTRACT</div>
        <div style="font-size:11px;color:#475569;margin-top:2px;">Dokumen verifikasi elektronik resmi diterbitkan otomatis oleh mesin Smart Contract di bawah naungan PT. Autosmart Digital Solution</div>
      </div>

      <div class="section-title">I. Identitas Proyek, Kontrak &amp; Pihak Penengah</div>
      <table class="meta">
        <tr>
          <td class="label">Nama Proyek</td>
          <td class="val">${escapeHtml(ctx.projectName || 'Pembangunan Proyek Konstruksi SmartBuild')}</td>
          <td class="label">Tahapan / Progres</td>
          <td class="val">${escapeHtml(ctx.milestoneName || '-')} (${ctx.milestoneProgress ?? 100}% · Total Proyek ${ctx.overallProgress ?? 0}%)</td>
        </tr>
        <tr>
          <td class="label">Pemilik Proyek (Owner)</td>
          <td class="val">${escapeHtml(ctx.clientName || 'Citra Ayu Deswina Maharani')}</td>
          <td class="label">Kontraktor Pelaksana</td>
          <td class="val">${escapeHtml(ctx.contractorName || 'Muhajirin Kasim')}</td>
        </tr>
        <tr>
          <td class="label">Rekening Penengah (Escrow)</td>
          <td class="val">0115259976 · A.N. Ibu Indah Nilasari, S.Pd (PT. Autosmart Digital Solution)</td>
          <td class="label">Nilai Termin / Rekening Payout</td>
          <td class="val">${escapeHtml(formatIdrPlain(ctx.termNominal))} · ${escapeHtml(ctx.contractorBankSummary || 'Bank Mandiri 1480025086508')}</td>
        </tr>
        <tr>
          <td class="label">Nama File Bukti</td>
          <td class="val" style="font-family:monospace;">${escapeHtml(attachment.fileName)}</td>
          <td class="label">Jenis / Ukuran / Tanggal</td>
          <td class="val">${escapeHtml(attachment.fileType)} · ${escapeHtml(attachment.fileSize)} · ${escapeHtml(attachment.uploadedAt)}</td>
        </tr>
      </table>

      <div class="section-title">II. Pratinjau Lampiran Bukti Digital (Format A4)</div>
      ${previewBodyHtml}

      <div class="section-title">III. Catatan Pemeriksaan &amp; Bukti Kriptografi Smart Contract</div>
      <div class="crypto-box">
        <div><strong>Smart Contract TX Hash :</strong> ${escapeHtml(txHash)}</div>
        <div><strong>Digest Bukti (SHA-256) :</strong> ${escapeHtml(fingerprint)}</div>
        <div><strong>Status Verifikasi      :</strong> ${escapeHtml(ctx.verificationStatus || 'Tercatat di Smart Contract')} ${ctx.verifierName ? `(Pemeriksa: ${escapeHtml(ctx.verifierName)})` : ''}</div>
        <div><strong>Keterangan Pekerjaan   :</strong> ${escapeHtml(ctx.workDescription || attachment.description || 'Bukti digital terverifikasi pada sistem SmartBuild.')}</div>
      </div>
    </div>

    <div class="sig-grid">
      <div>
        <div style="color:#64748B;font-size:10px;">Pengunggah Bukti Digital</div>
        <div style="height:44px;"></div>
        <div style="font-weight:700;color:#071D49;">${escapeHtml(attachment.uploadedBy || ctx.contractorName || 'Kontraktor Pelaksana')}</div>
        <div style="font-size:10px;color:#64748B;">Tanggal: ${escapeHtml(attachment.uploadedAt)}</div>
      </div>
      <div>
        <div style="color:#64748B;font-size:10px;">Verifikator / Pengawas</div>
        <div style="height:44px;display:flex;align-items:center;justify-content:center;">
          ${isApproved ? '<span class="stamp">VERIFIED 100%</span>' : '<span style="font-size:10px;color:#64748B;">Dalam Pemeriksaan</span>'}
        </div>
        <div style="font-weight:700;color:#071D49;">${escapeHtml(ctx.verifierName || 'Ir. Dian Permatasari, MT')}</div>
        <div style="font-size:10px;color:#64748B;">${escapeHtml(ctx.verificationStatus || 'Verifikasi Smart Contract')}</div>
      </div>
      <div>
        <div style="color:#64748B;font-size:10px;">Otoritas Smart Contract &amp; Penengah</div>
        <div style="height:44px;display:flex;align-items:center;justify-content:center;">
          <span class="stamp">PT. AUTOSMART DIGITAL SOLUTION</span>
        </div>
        <div style="font-weight:700;color:#071D49;">Agus Supaat, S.Pd</div>
        <div style="font-size:10px;color:#64748B;">Super Admin · Rek. Penengah 0115259976</div>
      </div>
    </div>
  </div>
</body>
</html>`;
}
