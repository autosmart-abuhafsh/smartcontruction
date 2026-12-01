import React, { useMemo } from 'react';
import {
  X,
  Download,
  Printer,
  FileCheck2,
  ShieldCheck,
  FileText,
  ExternalLink,
  CheckCircle2,
  Clock,
  Landmark,
} from 'lucide-react';
import { SmartBuildLogo } from './SmartBuildBrand';
import { formatDateID, formatRupiah } from '../utils/calculations';
import {
  SmartContractEvidenceContext,
  buildOfficialSmartContractA4Html,
  computeEvidenceFingerprint,
  decodeDataUrlText,
  detectEvidencePreviewKind,
  parseCsvPreviewRows,
} from '../utils/evidenceA4';

interface DigitalEvidenceA4ModalProps {
  context: SmartContractEvidenceContext;
  onClose: () => void;
  onApproveAdminDoc?: () => void;
}

export const DigitalEvidenceA4Modal: React.FC<DigitalEvidenceA4ModalProps> = ({
  context,
  onClose,
  onApproveAdminDoc,
}) => {
  const { attachment } = context;

  const previewKind = useMemo(
    () =>
      detectEvidencePreviewKind(
        attachment.fileName,
        attachment.mimeType,
        attachment.fileDataUrl
      ),
    [attachment.fileName, attachment.mimeType, attachment.fileDataUrl]
  );

  const decodedText = useMemo(() => {
    if (previewKind === 'text' || previewKind === 'csv') {
      return decodeDataUrlText(attachment.fileDataUrl);
    }
    return null;
  }, [previewKind, attachment.fileDataUrl]);

  const csvRows = useMemo(() => {
    if (previewKind === 'csv' && decodedText) {
      return parseCsvPreviewRows(decodedText, 30);
    }
    return [];
  }, [previewKind, decodedText]);

  const fingerprint = useMemo(
    () =>
      computeEvidenceFingerprint(
        `${attachment.id}|${attachment.fileName}|${attachment.uploadedAt}|${context.projectName || ''}|${context.milestoneName || ''}|${(attachment.fileDataUrl || '').slice(0, 128)}`
      ),
    [attachment, context.projectName, context.milestoneName]
  );

  const certNumber = useMemo(
    () =>
      `SC-EVD/ADS/2026/${(attachment.id || 'DOC')
        .replace(/[^a-zA-Z0-9]/g, '')
        .slice(-8)
        .toUpperCase()}`,
    [attachment.id]
  );

  const txHash = context.smartContractTxHash || `0xSC${fingerprint.slice(2, 26)}`;

  const isSmartContractVerified =
    context.verificationStatus === 'Disetujui' ||
    context.paymentStatus === 'Berhasil' ||
    context.verificationStatus === 'Dokumen Lengkap & Valid';

  const handleDownloadOfficialA4 = () => {
    const html = buildOfficialSmartContractA4Html(context);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const safeName = (attachment.fileName || 'Bukti_Digital')
      .replace(/\.[^/.]+$/, '')
      .replace(/[^a-zA-Z0-9_-]/g, '_');
    const a = document.createElement('a');
    a.href = url;
    a.download = `Sertifikat_Resmi_SmartContract_A4_${safeName}.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownloadOriginalFile = () => {
    if (!attachment.fileDataUrl) return;
    const a = document.createElement('a');
    a.href = attachment.fileDataUrl;
    a.download = attachment.fileName || 'Bukti_Digital_SmartBuild';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handlePrintA4 = () => {
    window.print();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Pratinjau Format A4 Bukti Digital ${attachment.fileName}`}
      className="fixed inset-0 z-[80] bg-slate-950/80 backdrop-blur-xs flex flex-col overflow-hidden print-a4-overlay"
    >
      {/* Top Action Bar (Hidden when printing) */}
      <div className="no-print shrink-0 bg-[#071D49] text-white border-b border-white/15 px-3 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <FileCheck2 className="w-5 h-5 text-emerald-400 shrink-0" />
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-bold truncate">
              Pratinjau Dokumen Resmi A4 · {attachment.fileName}
            </div>
            <div className="text-[11px] text-blue-200 truncate">
              Smart Contract Digital Evidence · PT. Autosmart Digital Solution
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onApproveAdminDoc && (
            <button
              type="button"
              onClick={onApproveAdminDoc}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>Validasi Lengkap</span>
            </button>
          )}
          <button
            type="button"
            onClick={handlePrintA4}
            className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold flex items-center gap-1.5 border border-white/15 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 shrink-0" />
            <span>Cetak / PDF A4</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadOfficialA4}
            className="px-3 py-1.5 rounded-lg bg-[#10B981] hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>Unduh Sertifikat Resmi A4</span>
          </button>
          {attachment.fileDataUrl && (
            <button
              type="button"
              onClick={handleDownloadOriginalFile}
              className="px-3 py-1.5 rounded-lg bg-[#1264F4] hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5 shrink-0" />
              <span>Unduh File Asli</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pratinjau A4"
            className="p-1.5 rounded-lg bg-white/10 hover:bg-red-600/80 text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Scrollable A4 Paper Viewport */}
      <div className="flex-1 overflow-y-auto p-3 sm:p-6 md:p-8 flex justify-center print-a4-scroll">
        <article className="print-a4-sheet w-full max-w-[794px] bg-white text-slate-900 rounded-md shadow-2xl border border-slate-300 p-5 sm:p-9 md:p-11 flex flex-col justify-between gap-6 h-fit">
          <div className="space-y-5">
            {/* Official Letterhead — PT. Autosmart Digital Solution */}
            <header className="pb-4 border-b-[3px] border-[#071D49] flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
              <div className="flex items-start gap-3">
                <SmartBuildLogo className="w-11 h-11 shrink-0" />
                <div>
                  <div className="text-base sm:text-lg font-extrabold tracking-tight text-[#071D49] leading-tight">
                    PT. AUTOSMART DIGITAL SOLUTION
                  </div>
                  <div className="text-[10px] sm:text-[11px] font-bold tracking-wider uppercase text-[#1264F4] mt-0.5">
                    SmartBuild Smart Contract · Digital Evidence &amp; Escrow Authority
                  </div>
                  <div className="text-[10px] sm:text-[11px] text-slate-500 mt-1">
                    Pihak Penengah Resmi: Rek. <strong className="font-mono text-slate-800">0115259976</strong> A.N. Ibu Indah Nilasari, S.Pd · Super Admin: Agus Supaat, S.Pd
                  </div>
                </div>
              </div>

              <div className="sm:text-right shrink-0 space-y-1.5">
                <div className="font-mono text-[11px] font-bold text-[#071D49]">
                  No: {certNumber}
                </div>
                <div
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-[10px] font-extrabold tracking-wide uppercase ${
                    isSmartContractVerified
                      ? 'bg-emerald-50 border-emerald-400 text-emerald-800'
                      : 'bg-blue-50 border-blue-300 text-blue-800'
                  }`}
                >
                  {isSmartContractVerified ? (
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>
                    {isSmartContractVerified
                      ? 'Terverifikasi Smart Contract'
                      : 'Tercatat di Smart Contract'}
                  </span>
                </div>
              </div>
            </header>

            {/* Document Title */}
            <div className="text-center space-y-1">
              <h2 className="text-sm sm:text-base font-extrabold text-[#071D49] tracking-wide uppercase">
                Sertifikat Resmi Bukti Digital (Digital Evidence) &amp; Smart Contract
              </h2>
              <p className="text-[11px] text-slate-500">
                Dokumen pratinjau format A4 resmi diterbitkan oleh sistem Smart Contract di bawah naungan{' '}
                <strong className="text-slate-700">PT. Autosmart Digital Solution</strong>.
              </p>
            </div>

            {/* Section I: Metadata Table */}
            <section className="space-y-2">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#071D49] border-l-[3px] border-[#1264F4] pl-2">
                I. Identitas Proyek, Kontrak &amp; Pihak Penengah
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 border border-slate-300 rounded-lg overflow-hidden text-xs">
                <div className="p-2.5 border-b sm:border-r border-slate-200 bg-slate-50/70">
                  <div className="text-[10px] text-slate-500 font-semibold uppercase">Nama Proyek</div>
                  <div className="font-bold text-slate-900 mt-0.5">
                    {context.projectName || 'Proyek Konstruksi SmartBuild'}
                  </div>
                  {context.projectLocation && (
                    <div className="text-[11px] text-slate-500">{context.projectLocation}</div>
                  )}
                </div>
                <div className="p-2.5 border-b border-slate-200 bg-slate-50/70">
                  <div className="text-[10px] text-slate-500 font-semibold uppercase">
                    Tahapan &amp; Realisasi Progres
                  </div>
                  <div className="font-bold text-[#1264F4] mt-0.5">
                    {context.milestoneName || 'Tahapan Konstruksi'}{' '}
                    {typeof context.milestoneProgress === 'number'
                      ? `(${context.milestoneProgress}%)`
                      : ''}
                  </div>
                  {typeof context.overallProgress === 'number' && (
                    <div className="text-[11px] text-slate-600 font-mono">
                      Total Progres Proyek: {context.overallProgress}%
                    </div>
                  )}
                </div>

                <div className="p-2.5 border-b sm:border-r border-slate-200">
                  <div className="text-[10px] text-slate-500 font-semibold uppercase">
                    Pemilik Proyek (Owner)
                  </div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {context.clientName || 'Citra Ayu Deswina Maharani'}
                  </div>
                </div>
                <div className="p-2.5 border-b border-slate-200">
                  <div className="text-[10px] text-slate-500 font-semibold uppercase">
                    Kontraktor Pelaksana
                  </div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {context.contractorName || 'Muhajirin Kasim'}
                  </div>
                  {context.contractorBankSummary && (
                    <div className="text-[11px] font-mono text-slate-500">
                      {context.contractorBankSummary}
                    </div>
                  )}
                </div>

                <div className="p-2.5 border-b sm:border-b-0 sm:border-r border-slate-200 bg-emerald-50/40">
                  <div className="text-[10px] text-emerald-700 font-bold uppercase flex items-center gap-1">
                    <Landmark className="w-3 h-3" />
                    <span>Rekening Pihak Penengah (Escrow)</span>
                  </div>
                  <div className="font-bold text-slate-900 mt-0.5 font-mono">
                    0115259976 · A.N. Ibu Indah Nilasari, S.Pd
                  </div>
                  <div className="text-[11px] text-emerald-800 font-semibold">
                    PT. Autosmart Digital Solution
                  </div>
                </div>
                <div className="p-2.5 bg-slate-50/40">
                  <div className="text-[10px] text-slate-500 font-semibold uppercase">
                    Berkas Bukti Digital &amp; Nilai Termin
                  </div>
                  <div className="font-mono font-bold text-slate-900 mt-0.5 break-all">
                    {attachment.fileName}
                  </div>
                  <div className="text-[11px] text-slate-600 mt-0.5">
                    {attachment.fileType} · {attachment.fileSize} · {formatDateID(attachment.uploadedAt)}
                    {context.termNominal ? ` · ${formatRupiah(context.termNominal)}` : ''}
                  </div>
                </div>
              </div>
            </section>

            {/* Section II: A4 Visual Evidence Preview Area */}
            <section className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#071D49] border-l-[3px] border-[#1264F4] pl-2">
                  II. Pratinjau Lampiran Bukti Digital (Format A4)
                </div>
                <span className="text-[10px] font-mono uppercase text-slate-500">
                  Mode: {previewKind === 'image' ? 'Visual Foto' : previewKind === 'pdf' ? 'Dokumen PDF A4' : previewKind === 'csv' ? 'Tabel Data CSV' : previewKind === 'text' ? 'Dokumen Teks' : 'Lampiran Resmi'}
                </span>
              </div>

              {previewKind === 'image' && attachment.fileDataUrl ? (
                <div className="rounded-lg border border-slate-300 bg-slate-50 p-3 flex flex-col items-center justify-center">
                  <img
                    src={attachment.fileDataUrl}
                    alt={attachment.fileName}
                    className="max-h-[460px] w-auto max-w-full object-contain rounded shadow-xs bg-white"
                  />
                  <div className="mt-2.5 text-[11px] text-slate-600 font-mono text-center break-all">
                    Gambar Bukti Lapangan: {attachment.fileName} ({attachment.fileSize})
                  </div>
                </div>
              ) : previewKind === 'pdf' && attachment.fileDataUrl ? (
                <div className="rounded-lg border border-slate-300 bg-slate-100 overflow-hidden">
                  <iframe
                    title={`Pratinjau PDF ${attachment.fileName}`}
                    src={attachment.fileDataUrl}
                    className="w-full h-[520px] bg-white"
                  />
                  <div className="px-3 py-2 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-600">
                    <span className="font-mono truncate">{attachment.fileName}</span>
                    <button
                      type="button"
                      onClick={handleDownloadOriginalFile}
                      className="text-[#1264F4] font-bold hover:underline shrink-0 cursor-pointer"
                    >
                      Unduh PDF Asli
                    </button>
                  </div>
                </div>
              ) : previewKind === 'csv' && csvRows.length > 0 ? (
                <div className="rounded-lg border border-slate-300 overflow-x-auto bg-white">
                  <table className="w-full border-collapse text-[11px]">
                    <thead>
                      <tr className="bg-[#071D49] text-white">
                        {csvRows[0].map((col, idx) => (
                          <th
                            key={`${col}-${idx}`}
                            className="px-2.5 py-2 text-left font-bold border border-slate-700"
                          >
                            {col || `Kolom ${idx + 1}`}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {csvRows.slice(1).map((row, rIdx) => (
                        <tr
                          key={rIdx}
                          className={rIdx % 2 === 0 ? 'bg-white' : 'bg-slate-50'}
                        >
                          {row.map((cell, cIdx) => (
                            <td
                              key={cIdx}
                              className="px-2.5 py-1.5 border border-slate-200 text-slate-800"
                            >
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : previewKind === 'text' && decodedText ? (
                <div className="rounded-lg border border-slate-300 bg-slate-50 p-4">
                  <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-slate-800 max-h-[420px] overflow-y-auto">
                    {decodedText}
                  </pre>
                </div>
              ) : (
                <div className="rounded-lg border border-slate-300 bg-slate-50 p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <div className="w-12 h-12 rounded-xl bg-[#071D49] text-white flex items-center justify-center shrink-0">
                        <FileText className="w-6 h-6" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-[#1264F4]">
                          Dokumen Digital Terdaftar Smart Contract
                        </div>
                        <div className="text-sm font-bold font-mono text-slate-900 break-all mt-0.5">
                          {attachment.fileName}
                        </div>
                        <div className="text-xs text-slate-600 mt-1">
                          Jenis: <strong>{attachment.fileType}</strong> · Ukuran:{' '}
                          <strong>{attachment.fileSize}</strong> · Format:{' '}
                          <code className="font-mono">{attachment.mimeType || 'File Dokumen'}</code>
                        </div>
                      </div>
                    </div>

                    {attachment.fileDataUrl && (
                      <button
                        type="button"
                        onClick={handleDownloadOriginalFile}
                        className="px-3.5 py-2 rounded-lg bg-[#1264F4] hover:bg-blue-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Unduh &amp; Buka File Asli</span>
                      </button>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 border-t border-slate-200 pt-3 leading-relaxed">
                    {context.workDescription ||
                      attachment.description ||
                      'Berkas bukti digital telah diarsipkan secara utuh ke dalam sistem Smart Contract PT. Autosmart Digital Solution dan dapat diunduh kapan saja untuk pemeriksaan lanjutan.'}
                  </p>
                </div>
              )}
            </section>

            {/* Section III: Cryptographic Proof & Verification Details */}
            <section className="space-y-2">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#071D49] border-l-[3px] border-[#1264F4] pl-2">
                III. Jejak Kriptografi &amp; Pengesahan Smart Contract
              </div>
              <div className="rounded-lg border border-slate-300 bg-slate-50/90 p-3.5 space-y-1.5 font-mono text-[11px] text-slate-800">
                <div className="flex flex-col sm:flex-row sm:gap-2">
                  <span className="text-slate-500 sm:w-44 shrink-0">Smart Contract TX Hash:</span>
                  <span className="font-bold text-[#071D49] break-all">{txHash}</span>
                </div>
                <div className="flex flex-col sm:flex-row sm:gap-2">
                  <span className="text-slate-500 sm:w-44 shrink-0">Sidik Jari Bukti (SHA-256):</span>
                  <span className="font-bold text-emerald-700 break-all">{fingerprint}</span>
                </div>
                <div className="flex flex-col sm:flex-row sm:gap-2">
                  <span className="text-slate-500 sm:w-44 shrink-0">Status Proses Smart Contract:</span>
                  <span className="font-bold text-slate-900">
                    {context.verificationStatus || 'Tercatat Otomatis di Smart Contract'}
                    {context.paymentStatus ? ` · Pembayaran: ${context.paymentStatus}` : ''}
                  </span>
                </div>
                {(context.workDescription || context.verifierNotes) && (
                  <div className="flex flex-col sm:flex-row sm:gap-2 font-sans pt-1 border-t border-slate-200">
                    <span className="text-slate-500 sm:w-44 shrink-0 font-mono">Catatan Resmi:</span>
                    <span className="text-slate-700">
                      {context.verifierNotes || context.workDescription}
                    </span>
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* Official Signature & Stamp Footer */}
          <footer className="pt-4 border-t border-slate-300 grid grid-cols-1 sm:grid-cols-3 gap-4 text-center text-xs">
            <div className="p-2.5 rounded-lg bg-slate-50/60 border border-slate-200/80 flex flex-col justify-between min-h-[112px]">
              <div className="text-[10px] font-semibold uppercase text-slate-500">
                Pengunggah Bukti Digital
              </div>
              <div className="text-[10px] font-mono text-slate-400 my-2">
                Ditandatangani Digital
              </div>
              <div>
                <div className="font-bold text-[#071D49]">
                  {attachment.uploadedBy || context.contractorName || 'Kontraktor Pelaksana'}
                </div>
                <div className="text-[10px] text-slate-500">
                  {formatDateID(attachment.uploadedAt)}
                </div>
              </div>
            </div>

            <div className="p-2.5 rounded-lg bg-slate-50/60 border border-slate-200/80 flex flex-col justify-between min-h-[112px]">
              <div className="text-[10px] font-semibold uppercase text-slate-500">
                Verifikator / Pengawas
              </div>
              <div className="my-2 flex items-center justify-center">
                {isSmartContractVerified ? (
                  <span className="px-2.5 py-1 rounded border-2 border-emerald-600 text-emerald-700 font-extrabold text-[10px] tracking-wider uppercase">
                    TERVERIFIKASI 100%
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded border border-blue-300 text-blue-700 font-bold text-[10px]">
                    MENUNGGU VALIDASI
                  </span>
                )}
              </div>
              <div>
                <div className="font-bold text-[#071D49]">
                  {context.verifierName || 'Ir. Dian Permatasari, MT'}
                </div>
                <div className="text-[10px] text-slate-500">
                  {context.verificationDate ? formatDateID(context.verificationDate) : 'Verifikasi Lapangan'}
                </div>
              </div>
            </div>

            <div className="p-2.5 rounded-lg bg-emerald-50/50 border border-emerald-200 flex flex-col justify-between min-h-[112px]">
              <div className="text-[10px] font-bold uppercase text-emerald-800">
                Otoritas Smart Contract
              </div>
              <div className="my-2 flex items-center justify-center">
                <span className="px-2.5 py-1 rounded border-2 border-[#071D49] text-[#071D49] font-extrabold text-[9.5px] tracking-wider uppercase leading-tight">
                  PT. AUTOSMART DIGITAL SOLUTION
                </span>
              </div>
              <div>
                <div className="font-bold text-[#071D49]">Agus Supaat, S.Pd</div>
                <div className="text-[10px] text-slate-600">
                  Super Admin · Penengah 0115259976
                </div>
              </div>
            </div>
          </footer>
        </article>
      </div>
    </div>
  );
};
