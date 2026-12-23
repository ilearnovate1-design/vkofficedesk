export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect width="32" height="32" rx="7" fill="#1F2937" />
      <path d="M7 9.5L13.5 23H10.1L4.5 11.2L7 9.5Z" fill="#2563EB" />
      <path d="M13.5 23L19.5 9.5H23L16.5 23H13.5Z" fill="#EAB308" />
      <path d="M22.5 15.8L27.5 10.5V14.6L24.7 17.6L27.8 22.8H24.2L21.1 17.6L22.5 15.8Z" fill="#EA580C" />
    </svg>
  );
}
