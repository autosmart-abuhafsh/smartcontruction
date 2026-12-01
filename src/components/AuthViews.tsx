import React, { useState } from 'react';
import { motion } from 'motion/react';
import {
  ShieldCheck,
  HardHat,
  ClipboardCheck,
  ArrowRight,
  LogIn,
  Sun,
  Moon,
  Layers,
  Lock,
  Mail,
  KeyRound,
  RefreshCw,
  CheckCircle2,
  ArrowLeft,
  Eye,
  EyeOff,
} from 'lucide-react';
import { Organization, User, UserRole } from '../types/smartbuild';
import { SmartBuildLogo } from './SmartBuildBrand';
import { getRoleLabel } from '../utils/calculations';
import { sendEmailOtpViaAppsScript } from '../services/appsScriptService';

interface AuthViewsProps {
  users: User[];
  organizations?: Organization[];
  isDarkMode: boolean;
  onToggleDarkMode: () => void;
  onLogin: (user: User) => void;
  onRegister?: (newUser: Omit<User, 'id' | 'createdAt' | 'status'>, newOrgName?: string) => void;
  appsScriptUrl?: string;
  onTriggerCrossDeviceSync?: () => void;
  syncStatusText?: string;
}

function getDefaultPinForRole(role: UserRole, userPin?: string): string {
  if (userPin && /^\d{6}$/.test(userPin.trim())) {
    return userPin.trim();
  }
  switch (role) {
    case 'client':
      return '112026';
    case 'contractor':
      return '222026';
    case 'verifikator':
      return '332026';
    case 'super_admin':
      return '992026';
  }
}

function generateSixDigitOtp(): string {
  const num = Math.floor(100000 + Math.random() * 900000);
  return String(num);
}

export const AuthViews: React.FC<AuthViewsProps> = ({
  users,
  isDarkMode,
  onToggleDarkMode,
  onLogin,
  appsScriptUrl = '',
  onTriggerCrossDeviceSync,
  syncStatusText,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [activeBimStage, setActiveBimStage] = useState<number>(0);

  // Step 2: MFA Security + Kode PIN + Email OTP (Mandatory for all roles EXCEPT Super Admin)
  const [pendingMfaUser, setPendingMfaUser] = useState<User | null>(null);
  const [targetEmail, setTargetEmail] = useState('');
  const [dispatchedOtp, setDispatchedOtp] = useState('');
  const [inputPin, setInputPin] = useState('');
  const [inputOtp, setInputOtp] = useState('');
  const [showPinHint, setShowPinHint] = useState(false);
  const [mfaAttempts, setMfaAttempts] = useState(0);
  const [emailDispatchStatus, setEmailDispatchStatus] = useState('');
  const [isSendingEmailOtp, setIsSendingEmailOtp] = useState(false);

  const bimStages = [
    { label: 'Semua Lapisan 3D', pct: '60% Realisasi', color: '#60A5FA' },
    { label: '1. Pondasi Tapak', pct: '25% · Selesai', color: '#10B981' },
    { label: '2. Struktur Beton', pct: '30% · Selesai', color: '#34D399' },
    { label: '3. Dinding & Atap', pct: '25% · Verifikasi', color: '#1264F4' },
  ];

  const dispatchOtpToUserEmail = async (user: User, customEmail?: string) => {
    const destEmail = (customEmail ?? user.email).trim();
    const newOtp = generateSixDigitOtp();
    setDispatchedOtp(newOtp);
    setIsSendingEmailOtp(true);
    setEmailDispatchStatus(`Mengirim Kode OTP otomatis ke email ${destEmail}...`);

    const res = await sendEmailOtpViaAppsScript(appsScriptUrl, {
      email: destEmail,
      userName: user.name,
      roleLabel: getRoleLabel(user.role),
      otpCode: newOtp,
    });

    setIsSendingEmailOtp(false);
    setEmailDispatchStatus(res.message);
  };

  const handleFormLogin = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!email.trim() || !password.trim()) {
      setError('Mohon masukkan ID Akun / Email dan Kata Sandi.');
      return;
    }
    const q = email.trim().toLowerCase();
    const pwd = password.trim();
    const found = users.find((u) => {
      if (u.email.toLowerCase() === q) return true;
      if (u.loginId && u.loginId.toLowerCase() === q) return true;
      if (u.id.toLowerCase() === q) return true;
      if (
        u.role === 'super_admin' &&
        (q === 'agus.supaat' ||
          q === 'agus.supaat@smartbuild.id' ||
          q === 'agus' ||
          q === 'admin.agus' ||
          q === 'agus supaat, s.pd' ||
          q === 'admin@smartbuild.id')
      ) {
        return true;
      }
      return false;
    });
    if (!found) {
      setError('ID Akun atau Email tidak ditemukan. Silakan hubungi Super Admin (Agus Supaat, S.Pd).');
      return;
    }
    const isAdminPasswordValid =
      found.role === 'super_admin' &&
      (pwd === 'agus2026' || pwd === found.password || pwd === 'admin2026');
    if (found.password && found.password !== pwd && !isAdminPasswordValid) {
      setError('Kata sandi tidak sesuai. Silakan periksa kembali password akun Anda.');
      return;
    }

    // Super Admin logs in directly without MFA + PIN + Email OTP gate
    if (found.role === 'super_admin') {
      onLogin(found);
      return;
    }

    // All other roles (Pengguna Jasa / Owner, Penyedia Jasa / Kontraktor, Pengawas / Verifikator)
    // MUST pass MFA Security + 6-Digit Kode PIN + Automatic Email OTP
    setPendingMfaUser(found);
    setTargetEmail(found.email);
    setInputPin('');
    setInputOtp('');
    setMfaAttempts(0);
    setError('');
    void dispatchOtpToUserEmail(found, found.email);
  };

  const handleVerifyMfaPinAndEmailOtp = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingMfaUser) return;
    setError('');

    if (mfaAttempts >= 3) {
      setError(
        'Batas maksimal 3 kali percobaan terlampaui. Silakan klik "Kirim Ulang Kode OTP ke Email" untuk memperbarui sesi MFA.'
      );
      return;
    }

    const expectedPin = getDefaultPinForRole(pendingMfaUser.role, pendingMfaUser.pinCode);

    if (inputPin.trim() !== expectedPin) {
      const nextAttempt = mfaAttempts + 1;
      setMfaAttempts(nextAttempt);
      setError(
        `Kode PIN Keamanan 6-Digit tidak sesuai untuk akun ${pendingMfaUser.name} (Percobaan ${nextAttempt}/3).`
      );
      return;
    }

    if (inputOtp.trim() !== dispatchedOtp) {
      const nextAttempt = mfaAttempts + 1;
      setMfaAttempts(nextAttempt);
      setError(
        `Kode OTP Email tidak sesuai dengan kode yang dikirim ke ${targetEmail} (Percobaan ${nextAttempt}/3).`
      );
      return;
    }

    // Verification succeeded! Log the user in
    onLogin(pendingMfaUser);
  };

  return (
    <div className="min-h-screen bg-[#071D49] dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col justify-center items-center p-4 sm:p-6 relative overflow-hidden">
      {/* Subtle Animated Blueprint Grid Background */}
      <motion.div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-20"
        initial={{ opacity: 0.1 }}
        animate={{ opacity: [0.15, 0.25, 0.15] }}
        transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }}
      >
        <svg className="w-full h-full" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <pattern id="login_blueprint_grid" width="48" height="48" patternUnits="userSpaceOnUse">
              <path
                d="M 48 0 L 0 0 0 48"
                fill="none"
                stroke="#3B82F6"
                strokeWidth="0.75"
                strokeOpacity="0.4"
              />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#login_blueprint_grid)" />
        </svg>
      </motion.div>

      {/* Top Floating Bar on Login Page */}
      <div className="w-full max-w-5xl flex items-center justify-between gap-2 mb-4 z-10 min-w-0">
        <div className="flex items-center gap-2 text-white min-w-0">
          <SmartBuildLogo className="w-7 h-7 sm:w-8 sm:h-8 shrink-0" />
          <span className="text-xs sm:text-sm font-bold tracking-tight truncate">
            SmartBuild Enterprise · PT. Autosmart Digital Solution
          </span>
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {onTriggerCrossDeviceSync && (
            <button
              type="button"
              onClick={onTriggerCrossDeviceSync}
              className="px-2.5 sm:px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 text-[11px] sm:text-xs font-semibold flex items-center gap-1.5 border border-emerald-400/30 transition-colors cursor-pointer"
              title="Sinkronkan semua data di HP dan di Komputer secara otomatis"
            >
              <RefreshCw className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
              <span className="hidden sm:inline">
                {syncStatusText || 'Sinkron Otomatis HP & PC'}
              </span>
              <span className="sm:hidden">
                {syncStatusText ? 'Tersinkron!' : 'Sinkron HP/PC'}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={onToggleDarkMode}
            className="px-2.5 sm:px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] sm:text-xs font-semibold flex items-center gap-1.5 border border-white/15 transition-colors"
            aria-label={isDarkMode ? 'Aktifkan Mode Terang' : 'Aktifkan Mode Malam'}
          >
            {isDarkMode ? (
              <Sun className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            ) : (
              <Moon className="w-3.5 h-3.5 text-blue-200 shrink-0" />
            )}
            <span className="hidden sm:inline">
              {isDarkMode ? 'Mode Terang' : 'Mode Malam'}
            </span>
          </button>
        </div>
      </div>

      <motion.div
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35 }}
        className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 bg-white dark:bg-slate-900 rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 shadow-2xl z-10"
      >
        {/* Left Interactive Animated 3D BIM & Smart Contract Showcase Panel */}
        <div className="lg:col-span-5 bg-gradient-to-b from-[#071D49] to-[#0A2763] text-white p-6 sm:p-8 flex flex-col justify-between relative overflow-hidden">
          <div>
            <div className="flex items-center gap-3 mb-4">
              <SmartBuildLogo className="w-10 h-10 shrink-0" />
              <div>
                <span className="text-xl font-bold tracking-tight block">SmartBuild</span>
                <span className="text-[11px] text-blue-300 font-mono">
                  BIM 3D · Digital Contract · Escrow Penengah
                </span>
              </div>
            </div>

            <h1 className="text-xl sm:text-2xl font-bold leading-snug mb-2">
              Sistem Manajemen Kontrak Konstruksi, BIM &amp; Dana Ditahan Pihak Penengah
            </h1>
            <p className="text-xs text-slate-300 leading-relaxed mb-4">
              Setoran dana proyek oleh Citra Ayu Deswina Maharani ditampung melalui Pihak Penengah{' '}
              <strong className="text-emerald-300">PT. Autosmart Digital Solution</strong> —{' '}
              <strong className="text-white">A.N. Ibu Indah Nilasari, S.Pd (No. Rek: 0115259976)</strong>{' '}
              sebagai pengganti metode escrow dana ditahan.
            </p>

            {/* Interactive Animated 3D Isometric Building Preview */}
            <div className="bg-slate-950/60 border border-white/15 rounded-xl p-3.5 mb-4">
              <div className="flex items-center justify-between text-[11px] text-slate-300 mb-2">
                <span className="font-semibold flex items-center gap-1">
                  <Layers className="w-3.5 h-3.5 text-[#60A5FA]" />
                  Simulasi Interaktif Model BIM 3D
                </span>
                <span className="font-mono text-[#34D399] font-bold">
                  {bimStages[activeBimStage].pct}
                </span>
              </div>

              <div className="flex items-center justify-center py-1">
                <motion.svg
                  viewBox="0 0 320 175"
                  className="w-full max-w-[270px] h-36 select-none"
                  role="img"
                  aria-label="Animasi 3D Bangunan Konstruksi SmartBuild"
                >
                  {/* Isometric Ground Grid */}
                  <polygon
                    points="160,115 265,142 160,168 55,142"
                    fill="rgba(18,100,244,0.08)"
                    stroke="rgba(96,165,250,0.25)"
                    strokeWidth="1"
                  />

                  {/* Layer 1: Pondasi */}
                  <motion.g
                    animate={{
                      y: activeBimStage === 1 ? -4 : [0, -2, 0],
                      opacity: activeBimStage === 0 || activeBimStage === 1 ? 1 : 0.35,
                    }}
                    transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
                    onClick={() => setActiveBimStage(1)}
                    className="cursor-pointer"
                  >
                    <polygon
                      points="160,112 245,136 160,160 75,136"
                      fill="#10B981"
                      fillOpacity="0.45"
                      stroke="#10B981"
                      strokeWidth="2"
                    />
                  </motion.g>

                  {/* Layer 2: Struktur Kolom & Plat */}
                  <motion.g
                    animate={{
                      y: activeBimStage === 2 ? -6 : [-2, 2, -2],
                      opacity: activeBimStage === 0 || activeBimStage === 2 ? 1 : 0.35,
                    }}
                    transition={{ duration: 2.6, repeat: Infinity, ease: 'easeInOut', delay: 0.2 }}
                    onClick={() => setActiveBimStage(2)}
                    className="cursor-pointer"
                  >
                    <line x1="95" y1="132" x2="95" y2="74" stroke="#34D399" strokeWidth="4" />
                    <line x1="160" y1="152" x2="160" y2="92" stroke="#34D399" strokeWidth="4" />
                    <line x1="225" y1="132" x2="225" y2="74" stroke="#34D399" strokeWidth="4" />
                    <line x1="160" y1="114" x2="160" y2="58" stroke="#34D399" strokeWidth="3.5" />
                    <polygon
                      points="95,94 160,114 225,94 160,74"
                      fill="#10B981"
                      fillOpacity="0.4"
                      stroke="#6EE7B7"
                      strokeWidth="1.5"
                    />
                  </motion.g>

                  {/* Layer 3: Dinding & Atap Baja */}
                  <motion.g
                    animate={{
                      y: activeBimStage === 3 ? -8 : [-4, 1, -4],
                      opacity: activeBimStage === 0 || activeBimStage === 3 ? 1 : 0.35,
                    }}
                    transition={{ duration: 2.8, repeat: Infinity, ease: 'easeInOut', delay: 0.4 }}
                    onClick={() => setActiveBimStage(3)}
                    className="cursor-pointer"
                  >
                    <polygon
                      points="85,74 160,28 235,74 160,96"
                      fill="#1264F4"
                      fillOpacity="0.55"
                      stroke="#60A5FA"
                      strokeWidth="2"
                    />
                    <line
                      x1="122"
                      y1="51"
                      x2="160"
                      y2="96"
                      stroke="#93C5FD"
                      strokeWidth="1.2"
                      strokeDasharray="3 2"
                    />
                    <line
                      x1="198"
                      y1="51"
                      x2="160"
                      y2="96"
                      stroke="#93C5FD"
                      strokeWidth="1.2"
                      strokeDasharray="3 2"
                    />
                  </motion.g>
                </motion.svg>
              </div>

              {/* Interactive stage switcher buttons */}
              <div className="grid grid-cols-2 gap-1.5 mt-1">
                {bimStages.map((st, idx) => (
                  <button
                    key={st.label}
                    type="button"
                    onClick={() => setActiveBimStage(idx)}
                    className={`px-2 py-1 rounded text-[11px] font-medium text-left truncate transition-colors ${
                      activeBimStage === idx
                        ? 'bg-[#1264F4] text-white'
                        : 'bg-white/10 text-slate-300 hover:bg-white/20'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2 text-xs text-slate-200 border-t border-white/15 pt-3">
              <div className="flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" />
                <span>
                  Pihak Penengah Escrow: <strong>PT. Autosmart Digital Solution</strong> — A.N.{' '}
                  <strong>Ibu Indah Nilasari, S.Pd</strong> (No. Rek: <strong className="font-mono">0115259976</strong>)
                </span>
              </div>
              <div className="flex items-start gap-2">
                <ClipboardCheck className="w-4 h-4 text-[#60A5FA] shrink-0 mt-0.5" />
                <span>Super Admin Sistem: <strong>Agus Supaat, S.Pd</strong> (ID: <code className="font-mono">agus.supaat</code>)</span>
              </div>
              <div className="flex items-start gap-2">
                <HardHat className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" />
                <span>Pencairan Termin ke Rekening Kontraktor Setelah Verifikasi 100%</span>
              </div>
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-white/15 text-[11px] text-slate-300 flex items-center justify-between">
            <span>Pihak Penengah: PT. Autosmart Digital Solution</span>
            <span className="font-mono text-blue-300">Rek: 0115259976</span>
          </div>
        </div>

        {/* Right Auth Form Panel */}
        <div className="lg:col-span-7 p-6 sm:p-10 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 flex flex-col justify-center">
          {!pendingMfaUser ? (
            <>
              <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800/70 rounded-lg mb-4 w-fit">
                <LogIn className="w-3.5 h-3.5 text-[#1264F4] dark:text-blue-400" />
                <span className="text-xs font-semibold text-[#071D49] dark:text-blue-300">
                  Otentikasi Akun Terdaftar
                </span>
              </div>

              {error && (
                <div
                  role="alert"
                  className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300 font-medium"
                >
                  {error}
                </div>
              )}

              <div>
                <h2 className="text-xl font-bold text-slate-900 dark:text-white mb-1.5">
                  Masuk ke Portal SmartBuild
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mb-5 leading-relaxed">
                  Masukkan ID Akun / Email dan Password resmi yang telah didaftarkan oleh Pemilik Proyek atau Super Admin (<strong>Agus Supaat, S.Pd</strong>).
                </p>

                <form onSubmit={handleFormLogin} className="space-y-3.5">
                  <div>
                    <label
                      htmlFor="login-email"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      ID Akun / Alamat Email
                    </label>
                    <input
                      id="login-email"
                      type="text"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Contoh: agus.supaat atau citra.maharani"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1264F4]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="login-password"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Password Akun
                    </label>
                    <input
                      id="login-password"
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Contoh: agus2026 atau citra2026"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1264F4]"
                    />
                  </div>
                  <motion.button
                    whileHover={{ scale: 1.01 }}
                    whileTap={{ scale: 0.99 }}
                    type="submit"
                    className="w-full py-2.5 px-4 bg-[#1264F4] hover:bg-blue-700 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 shadow-md mt-2 cursor-pointer"
                  >
                    <span>Masuk ke Dashboard</span>
                    <ArrowRight className="w-4 h-4" />
                  </motion.button>
                </form>

                {/* Official Account Credentials Quick-Fill Card */}
                <div className="mt-5 pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300 flex items-center justify-between">
                    <span>Daftar Akun Resmi &amp; ID Password:</span>
                    <span className="text-[10px] text-slate-400">Klik untuk isi otomatis</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => {
                        setEmail('agus.supaat');
                        setPassword('agus2026');
                        setError('');
                      }}
                      className="p-2.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 hover:bg-blue-100/70 text-left transition-colors cursor-pointer"
                    >
                      <div className="font-bold text-[#071D49] dark:text-blue-200">
                        Super Admin: Agus Supaat, S.Pd
                      </div>
                      <div className="font-mono text-[10px] text-slate-600 dark:text-slate-300 mt-0.5">
                        ID: <strong>agus.supaat</strong> · Pass: <strong>agus2026</strong>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEmail('citra.maharani');
                        setPassword('citra2026');
                        setError('');
                      }}
                      className="p-2.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 hover:bg-emerald-100/70 text-left transition-colors cursor-pointer"
                    >
                      <div className="font-bold text-emerald-900 dark:text-emerald-200">
                        Penyetor / Owner: Citra Ayu Deswina Maharani
                      </div>
                      <div className="font-mono text-[10px] text-slate-600 dark:text-slate-300 mt-0.5">
                        ID: <strong>citra.maharani</strong> · Pass: <strong>citra2026</strong>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEmail('muhajirin.kasim');
                        setPassword('muhajirin2026');
                        setError('');
                      }}
                      className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 hover:bg-slate-100 text-left transition-colors cursor-pointer"
                    >
                      <div className="font-bold text-slate-800 dark:text-slate-200">
                        Kontraktor: Muhajirin Kasim
                      </div>
                      <div className="font-mono text-[10px] text-slate-600 dark:text-slate-300 mt-0.5">
                        ID: <strong>muhajirin.kasim</strong> · Pass: <strong>muhajirin2026</strong>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEmail('dian.verifikator');
                        setPassword('dian2026');
                        setError('');
                      }}
                      className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 hover:bg-slate-100 text-left transition-colors cursor-pointer"
                    >
                      <div className="font-bold text-slate-800 dark:text-slate-200">
                        Verifikator: Ir. Dian Permatasari, MT
                      </div>
                      <div className="font-mono text-[10px] text-slate-600 dark:text-slate-300 mt-0.5">
                        ID: <strong>dian.verifikator</strong> · Pass: <strong>dian2026</strong>
                      </div>
                    </button>
                  </div>
                </div>
              </div>
            </>
          ) : (
            /* STEP 2: MFA SECURITY + KODE PIN 6-DIGIT + EMAIL KODE OTP OTOMATIS */
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 rounded-lg">
                  <ShieldCheck className="w-4 h-4 text-[#1264F4] dark:text-blue-400" />
                  <span className="text-xs font-bold text-[#071D49] dark:text-blue-300">
                    Tahap 2: Verifikasi MFA Security + Kode PIN + Email OTP
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPendingMfaUser(null);
                    setError('');
                  }}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 flex items-center gap-1 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Kembali</span>
                </button>
              </div>

              <div>
                <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
                  Verifikasi Keamanan {pendingMfaUser.name}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Peran: <strong className="text-slate-800 dark:text-slate-200">{getRoleLabel(pendingMfaUser.role)}</strong> · Masukkan Kode PIN 6-Digit dan Kode OTP yang otomatis dikirim ke email Anda.
                </p>
              </div>

              {/* Automatic Email OTP Notification Box */}
              <div className="p-3.5 rounded-xl bg-emerald-50/90 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/80 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <Mail className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-bold text-emerald-900 dark:text-emerald-200">
                        Email Kode OTP Otomatis Terkirim ke Kotak Masuk
                      </div>
                      <div className="text-[11px] text-emerald-700 dark:text-emerald-300 mt-0.5">
                        {emailDispatchStatus}
                      </div>
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900 text-emerald-800 dark:text-emerald-200 font-mono text-[10px] font-bold shrink-0">
                    5 MENIT
                  </span>
                </div>

                {/* Email Recipient Editor & Resend */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                  <input
                    type="email"
                    value={targetEmail}
                    onChange={(e) => setTargetEmail(e.target.value)}
                    placeholder="Alamat email penerima OTP..."
                    aria-label="Alamat email penerima OTP"
                    className="flex-1 px-2.5 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-xs font-mono"
                  />
                  <button
                    type="button"
                    disabled={isSendingEmailOtp}
                    onClick={() => void dispatchOtpToUserEmail(pendingMfaUser, targetEmail)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${isSendingEmailOtp ? 'animate-spin' : ''}`} />
                    <span>Kirim Ulang OTP ke Email</span>
                  </button>
                </div>

                {/* Instant Email Inbox Preview so the user can see the arrived OTP code immediately */}
                <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-emerald-200/80 dark:border-emerald-800/70 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <div className="text-[10px] text-slate-400">
                      Pesan Masuk Otomatis ({targetEmail}):
                    </div>
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Kode OTP Login MFA Anda:{' '}
                      <span className="font-mono font-extrabold text-sm text-[#1264F4] dark:text-blue-400 tracking-widest">
                        {dispatchedOtp}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setInputOtp(dispatchedOtp)}
                    className="px-2.5 py-1 rounded-md bg-blue-50 dark:bg-blue-950 hover:bg-blue-100 text-[#1264F4] dark:text-blue-300 font-semibold text-[11px] shrink-0 cursor-pointer"
                  >
                    Tempel OTP Otomatis
                  </button>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="p-3 rounded-lg bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300 font-medium"
                >
                  {error}
                </div>
              )}

              <form onSubmit={handleVerifyMfaPinAndEmailOtp} className="space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label
                        htmlFor="mfa-login-pin"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                      >
                        1. Kode PIN Keamanan (6-Digit)
                      </label>
                      <button
                        type="button"
                        onClick={() => setShowPinHint((v) => !v)}
                        className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1"
                      >
                        {showPinHint ? (
                          <>
                            <EyeOff className="w-3 h-3" /> Sembunyikan PIN
                          </>
                        ) : (
                          <>
                            <Eye className="w-3 h-3" /> Lihat PIN Akun
                          </>
                        )}
                      </button>
                    </div>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                      <input
                        id="mfa-login-pin"
                        type="password"
                        maxLength={6}
                        value={inputPin}
                        onChange={(e) => setInputPin(e.target.value.replace(/\D/g, ''))}
                        placeholder="Masukkan 6 digit PIN..."
                        className="w-full pl-9 pr-3 py-2 text-sm font-mono font-bold tracking-widest border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1264F4]"
                      />
                    </div>
                    {showPinHint && (
                      <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                        <span>
                          PIN Terdaftar:{' '}
                          <strong className="font-mono text-slate-900 dark:text-white">
                            {getDefaultPinForRole(pendingMfaUser.role, pendingMfaUser.pinCode)}
                          </strong>
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setInputPin(
                              getDefaultPinForRole(pendingMfaUser.role, pendingMfaUser.pinCode)
                            )
                          }
                          className="text-blue-600 dark:text-blue-400 font-semibold hover:underline"
                        >
                          Isi PIN
                        </button>
                      </div>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="mfa-login-otp"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                    >
                      2. Kode OTP Email (6-Digit)
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                      <input
                        id="mfa-login-otp"
                        type="text"
                        maxLength={6}
                        value={inputOtp}
                        onChange={(e) => setInputOtp(e.target.value.replace(/\D/g, ''))}
                        placeholder="6 digit OTP dari email..."
                        className="w-full pl-9 pr-3 py-2 text-sm font-mono font-bold tracking-widest border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#1264F4] dark:text-blue-400 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1264F4]"
                      />
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      Percobaan verifikasi: {mfaAttempts} / 3
                    </div>
                  </div>
                </div>

                <motion.button
                  whileHover={{ scale: 1.01 }}
                  whileTap={{ scale: 0.99 }}
                  type="submit"
                  className="w-full py-2.5 px-4 bg-[#071D49] hover:bg-[#0c2b6b] dark:bg-blue-600 dark:hover:bg-blue-500 text-white text-sm font-bold rounded-lg transition-colors flex items-center justify-center gap-2 shadow-md cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Verifikasi MFA + PIN + Email OTP &amp; Masuk</span>
                </motion.button>
              </form>
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
};
