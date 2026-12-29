const E_MARK_SRC = `${import.meta.env.BASE_URL}images/etch-e-red.png`;
const WORDMARK_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };

export function EtchWordmark() {
  return (
    <span
      aria-hidden="true"
      className="whitespace-nowrap"
      style={WORDMARK_FONT}
    >
      <img
        src={E_MARK_SRC}
        alt=""
        className="mr-[-0.025em] inline-block align-baseline"
        style={{ width: "0.58em", height: "0.56em", objectFit: "contain" }}
      />
      <span>tch.</span>
    </span>
  );
}
