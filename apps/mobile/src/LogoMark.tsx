import Wordmark from "./Wordmark";

/** The logo mark alone. The version that draws itself is web only (LogoMark.web.tsx). */
export default function LogoMark({ size = 34 }: { size?: number }) {
  return <Wordmark size={size / 1.25} markOnly />;
}
