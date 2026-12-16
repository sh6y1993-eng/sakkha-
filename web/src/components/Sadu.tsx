/** نقشة مستوحاة من نسيج السدو الكويتي: تُستعمل لظهر الورق وشريط الطاولة. */
export function SaduDefs() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
      <defs>
        <pattern id="sadu" width="24" height="40" patternUnits="userSpaceOnUse">
          <rect width="24" height="40" fill="#0F6B50" />
          <path d="M0 0h24v4H0zM0 36h24v4H0z" fill="#E0B04A" />
          <path d="M0 6l6 6 6-6 6 6 6-6v4l-6 6-6-6-6 6-6-6z" fill="#FBF8EF" />
          <path d="M12 17l7 7-7 7-7-7z" fill="#0B1A36" />
          <path d="M12 21l3 3-3 3-3-3z" fill="#E0B04A" />
          <path d="M0 18l4 6-4 6zM24 18l-4 6 4 6z" fill="#0B1A36" />
          <path d="M0 34l3-3 3 3 3-3 3 3 3-3 3 3 3-3 3 3" stroke="#FBF8EF" strokeWidth="1.2" fill="none" />
        </pattern>
      </defs>
    </svg>
  );
}

export function SaduBand({ className = '' }: { className?: string }) {
  return (
    <svg className={`sadu-band ${className}`} aria-hidden="true" preserveAspectRatio="none">
      <rect width="100%" height="100%" fill="url(#sadu)" />
    </svg>
  );
}
