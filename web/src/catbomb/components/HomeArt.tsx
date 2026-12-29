/** رسم أصلي لشاشة الرئيسية: قطة جالسة بجوار قنبلة مشتعلة الفتيل على صندوق خشب. (viewBox 320×230) */
export function HomeArt() {
  return (
    <svg className="cb-home-art" viewBox="0 0 320 230" role="img" aria-label="قطة بجانب قنبلة مشتعلة الفتيل على صندوق خشب">
      <defs>
        <radialGradient id="cbBomb" cx="35%" cy="30%" r="75%"><stop offset="0" stopColor="#5b6070" /><stop offset=".45" stopColor="#23262f" /><stop offset="1" stopColor="#0c0d12" /></radialGradient>
        <linearGradient id="cbWood" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#b8793a" /><stop offset="1" stopColor="#7a4a22" /></linearGradient>
        <radialGradient id="cbSpark" cx="50%" cy="50%" r="50%"><stop offset="0" stopColor="#fff6b0" /><stop offset=".5" stopColor="#ffb02e" /><stop offset="1" stopColor="#ff6a2b" stopOpacity="0" /></radialGradient>
      </defs>
      <ellipse cx="160" cy="218" rx="140" ry="9" fill="#000" opacity=".28" />
      {/* الصندوق */}
      <path d="M26 156h176l8 14v44H18v-44z" fill="url(#cbWood)" stroke="#3b2210" strokeWidth="4" strokeLinejoin="round" />
      <path d="M26 156h176l8 14H18z" fill="#c98b4a" stroke="#3b2210" strokeWidth="4" strokeLinejoin="round" />
      <path d="M52 170v44M176 170v44" stroke="#4a4f5c" strokeWidth="9" />
      <path d="M18 190h192" stroke="#3b2210" strokeWidth="3" opacity=".55" />
      <rect x="102" y="176" width="22" height="26" rx="4" fill="#d9a441" stroke="#3b2210" strokeWidth="3" />
      <circle cx="113" cy="187" r="3.4" fill="#3b2210" />
      {/* القنبلة */}
      <path d="M122 80c4-14 18-18 28-30" fill="none" stroke="#7a4b22" strokeWidth="6" strokeLinecap="round" />
      <circle cx="154" cy="46" r="22" fill="url(#cbSpark)" />
      <path d="M154 28l4 13 13 1-10 8 3 13-10-7-10 7 3-13-10-8 13-1z" fill="#fff6b0" stroke="#ff8a1f" strokeWidth="2" strokeLinejoin="round" />
      <circle cx="114" cy="122" r="48" fill="url(#cbBomb)" stroke="#05060a" strokeWidth="4" />
      <rect x="98" y="66" width="34" height="18" rx="5" fill="#4a4f5c" stroke="#05060a" strokeWidth="4" />
      <ellipse cx="92" cy="104" rx="13" ry="8" fill="#fff" opacity=".3" transform="rotate(-35 92 104)" />
      {/* القطة */}
      <path d="M284 196c26-4 30-40 8-52" fill="none" stroke="#9aa0b4" strokeWidth="14" strokeLinecap="round" />
      <path d="M290 150c8 6 10 14 6 22" fill="none" stroke="#e9ecf4" strokeWidth="5" strokeLinecap="round" strokeDasharray="4 7" />
      <path d="M214 214c-8-34 4-72 40-72s48 38 40 72z" fill="#b5bacb" stroke="#3a3f52" strokeWidth="4" strokeLinejoin="round" />
      <path d="M236 214c-3-22 2-42 18-42s21 20 18 42z" fill="#f3f5fa" />
      <path d="M222 196h-12c-4 0-6 6-2 8h18zM282 196h12c4 0 6 6 2 8h-18z" fill="#f3f5fa" stroke="#3a3f52" strokeWidth="3" strokeLinejoin="round" />
      <path d="M222 182c-18 0-30-10-40-26" fill="none" stroke="#b5bacb" strokeWidth="14" strokeLinecap="round" />
      <circle cx="180" cy="152" r="9" fill="#f3f5fa" stroke="#3a3f52" strokeWidth="3" />
      <path d="M212 70l-6-34 28 18zM280 70l6-34-28 18z" fill="#b5bacb" stroke="#3a3f52" strokeWidth="4" strokeLinejoin="round" />
      <path d="M215 60l-3-17 14 9zM277 60l3-17-14 9z" fill="#f2a1b8" />
      <circle cx="246" cy="96" r="50" fill="#b5bacb" stroke="#3a3f52" strokeWidth="4" />
      <path d="M246 48v20M232 52l4 16M260 52l-4 16" stroke="#7d8397" strokeWidth="4" strokeLinecap="round" />
      <ellipse cx="246" cy="116" rx="30" ry="22" fill="#f3f5fa" />
      <ellipse cx="226" cy="92" rx="13" ry="16" fill="#fff" stroke="#3a3f52" strokeWidth="3" />
      <ellipse cx="266" cy="92" rx="13" ry="16" fill="#fff" stroke="#3a3f52" strokeWidth="3" />
      <circle cx="224" cy="95" r="8.5" fill="#37b36b" /><circle cx="264" cy="95" r="8.5" fill="#37b36b" />
      <circle cx="224" cy="95" r="4.6" fill="#10131a" /><circle cx="264" cy="95" r="4.6" fill="#10131a" />
      <circle cx="221" cy="91" r="2.6" fill="#fff" /><circle cx="261" cy="91" r="2.6" fill="#fff" />
      <path d="M240 108l6 6 6-6z" fill="#f2849f" stroke="#3a3f52" strokeWidth="2" strokeLinejoin="round" />
      <path d="M232 119q14 18 28 0z" fill="#7a1f2b" stroke="#3a3f52" strokeWidth="3" strokeLinejoin="round" />
      <path d="M240 128q6 6 12 0" fill="#f2849f" />
      <path d="M214 108l-16-3M214 114l-16 4M278 108l16-3M278 114l16 4" stroke="#3a3f52" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M296 36l3 8 8 3-8 3-3 8-3-8-8-3 8-3zM182 60l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="#ffd23f" />
    </svg>
  );
}

export function PawIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      <ellipse cx="12" cy="16.5" rx="5.2" ry="4.2" /><circle cx="5.4" cy="11" r="2.2" /><circle cx="9.4" cy="6.8" r="2.2" /><circle cx="14.6" cy="6.8" r="2.2" /><circle cx="18.6" cy="11" r="2.2" />
    </svg>
  );
}
