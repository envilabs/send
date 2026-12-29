import type { ReactNode } from "react";

const icon = (shape: ReactNode) => () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{shape}</svg>
);
export const Text = icon(<path d="M5 6h14M5 11h14M5 16h8" />);
export const Key = icon(<><circle cx="8" cy="15" r="4.5" /><path d="m11.3 11.7 7.7-7.7M15.5 7.5l3 3" /></>);
export const Env = icon(<><path d="M4 7h10" /><path d="M5 13h.01M10 13h.01M15 13h.01" strokeWidth="3.4" /><path d="M4 19h16" /></>);
export const File = icon(<><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></>);
export const Copy = icon(<><rect x="9" y="9" width="11" height="11" rx="3" /><path d="M15 9V7a3 3 0 0 0-3-3H7a3 3 0 0 0-3 3v5a3 3 0 0 0 3 3h2" /></>);
export const Done = icon(<path d="m5 12.5 4.5 4.5L19 7.5" />);
export const Eye = icon(<><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" /><circle cx="12" cy="12" r="2.8" /></>);
export const EyeOff = icon(<><path d="M4 4l16 16" /><path d="M9.5 5.8A9 9 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-2.7 3.4M6.3 7.7A15.5 15.5 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4.3-1.1" /></>);
export const Back = icon(<path d="m14.5 6-6 6 6 6" />);
export const Plus = icon(<path d="M12 5v14M5 12h14" />);
export const Close = icon(<path d="m7 7 10 10M17 7 7 17" />);
export const Download = icon(<path d="M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 20h14" />);
export const Person = icon(<><circle cx="12" cy="8" r="3.8" /><path d="M4.5 20c1-4 4-5.5 7.5-5.5s6.5 1.5 7.5 5.5" /></>);
export const Search = icon(<><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>);
export const Lock = icon(<><rect x="5" y="11" width="14" height="9" rx="3" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>);

/** The dots line up as an arrow and the bar carries them on. While something is on its way, they move. */
export const Mark = ({ size = 28, busy = false }: { size?: number; busy?: boolean }) => (
  <svg className="mark" data-busy={busy || undefined} width={size} height={size} viewBox="0 0 38 38" aria-hidden="true">
    <path fill="none" stroke="currentColor" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" d="M19.79 6 32.79 19 19.79 32" />
    <circle cx="5.21" cy="9.81" r="5" fill="#ff5a1f" /><circle cx="14.4" cy="19" r="5" fill="#ff9b3d" /><circle cx="5.21" cy="28.19" r="5" fill="#ffc07a" />
  </svg>
);
export const Logo = () => <span className="logo"><Mark size={26} /><span><b>envi</b> send</span></span>;
