const BACKDROP_URL = `${import.meta.env.BASE_URL}images/modern-squiggles-backdrop.webp`;

export function EtchPattern({ className = "" }: { className?: string }) {
  return (
    <img
      src={BACKDROP_URL}
      alt=""
      aria-hidden="true"
      className={`object-cover object-center select-none ${className}`}
    />
  );
}
