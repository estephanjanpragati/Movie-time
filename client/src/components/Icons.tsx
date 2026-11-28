import type { SVGProps } from 'react';

type P = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 24, children, ...rest }: P) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  );
}

export const IconBack = (p: P) => (
  <Svg {...p}>
    <path d="M15 18l-6-6 6-6" />
  </Svg>
);
export const IconVideo = (p: P) => (
  <Svg {...p}>
    <rect x="2.5" y="6" width="13" height="12" rx="3" />
    <path d="M15.5 10.5l5-3v9l-5-3" />
  </Svg>
);
export const IconVideoOff = (p: P) => (
  <Svg {...p}>
    <path d="M10 6h2.5a3 3 0 013 3v1.5l5-3v9l-3.4-2M15.5 15a3 3 0 01-3 3h-7a3 3 0 01-3-3V9a3 3 0 013-3" />
    <path d="M3 3l18 18" />
  </Svg>
);
/** TV with a play triangle: "watch together". */
export const IconWatch = (p: P) => (
  <Svg {...p}>
    <rect x="2.5" y="5" width="19" height="13" rx="3" />
    <path d="M8 21h8" />
    <path d="M10.5 9v5l4-2.5z" fill="currentColor" stroke="none" />
  </Svg>
);
export const IconMic = (p: P) => (
  <Svg {...p}>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0014 0M12 18v3" />
  </Svg>
);
export const IconMicOff = (p: P) => (
  <Svg {...p}>
    <path d="M15 10V6a3 3 0 00-5.7-1.3M9 9v2a3 3 0 004.6 2.5" />
    <path d="M5 11a7 7 0 0011.5 5.4M19 11a7 7 0 01-.4 2.3M12 18v3M3 3l18 18" />
  </Svg>
);
export const IconHangUp = (p: P) => (
  <Svg {...p}>
    <path
      d="M3.3 14.6c-.6-.6-.6-1.7.1-2.3C5.7 10.2 8.7 9 12 9s6.3 1.2 8.6 3.3c.7.6.7 1.7.1 2.3l-1.4 1.5c-.5.5-1.3.6-1.9.2l-2-1.3c-.5-.3-.8-.9-.7-1.5l.2-1.3a11 11 0 00-5.8 0l.2 1.3c.1.6-.2 1.2-.7 1.5l-2 1.3c-.6.4-1.4.3-1.9-.2z"
      fill="currentColor"
      stroke="none"
    />
  </Svg>
);
export const IconFlip = (p: P) => (
  <Svg {...p}>
    <path d="M4 9V7a2 2 0 012-2h2l1.5-2h5L16 5h2a2 2 0 012 2v2M20 15v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2" />
    <path d="M8 12H3m0 0l2-2m-2 2l2 2M16 12h5m0 0l-2-2m2 2l-2 2" />
  </Svg>
);
export const IconSend = (p: P) => (
  <Svg {...p}>
    <path d="M4 12l16-8-6 16-2.5-6.5z" fill="currentColor" stroke="currentColor" strokeWidth={1.5} />
  </Svg>
);
export const IconHeart = (p: P & { filled?: boolean }) => {
  const { filled, ...rest } = p;
  return (
    <Svg {...rest}>
      <path
        d="M12 20s-7.5-4.4-7.5-10A4.5 4.5 0 0112 7.2 4.5 4.5 0 0119.5 10c0 5.6-7.5 10-7.5 10z"
        fill={filled ? 'currentColor' : 'none'}
      />
    </Svg>
  );
};
export const IconPlus = (p: P) => (
  <Svg {...p}>
    <path d="M12 5v14M5 12h14" />
  </Svg>
);
export const IconClose = (p: P) => (
  <Svg {...p}>
    <path d="M6 6l12 12M18 6L6 18" />
  </Svg>
);
export const IconCopy = (p: P) => (
  <Svg {...p}>
    <rect x="8" y="8" width="12" height="12" rx="2.5" />
    <path d="M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2" />
  </Svg>
);
export const IconShare = (p: P) => (
  <Svg {...p}>
    <path d="M12 15V3m0 0L8 7m4-4l4 4" />
    <path d="M5 12v6a2 2 0 002 2h10a2 2 0 002-2v-6" />
  </Svg>
);
export const IconLink = (p: P) => (
  <Svg {...p}>
    <path d="M10 14a4.5 4.5 0 006.4 0l3-3a4.5 4.5 0 00-6.4-6.4l-1 1" />
    <path d="M14 10a4.5 4.5 0 00-6.4 0l-3 3a4.5 4.5 0 006.4 6.4l1-1" />
  </Svg>
);
export const IconFile = (p: P) => (
  <Svg {...p}>
    <path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8z" />
    <path d="M14 3v5h5M10 11.5v5l4-2.5z" />
  </Svg>
);
export const IconScreen = (p: P) => (
  <Svg {...p}>
    <rect x="2.5" y="4" width="19" height="13" rx="2.5" />
    <path d="M8 21h8M12 17v4M12 13.5V8m0 0l-2.5 2.5M12 8l2.5 2.5" />
  </Svg>
);
export const IconCast = (p: P) => (
  <Svg {...p}>
    <path d="M3 8V7a3 3 0 013-3h12a3 3 0 013 3v10a3 3 0 01-3 3h-5" />
    <path d="M3 12a8 8 0 018 8M3 16a4 4 0 014 4" />
    <circle cx="3.5" cy="19.5" r="0.5" fill="currentColor" />
  </Svg>
);
export const IconChat = (p: P) => (
  <Svg {...p}>
    <path d="M20 12a8 8 0 01-11.6 7.1L4 20l1-4.1A8 8 0 1120 12z" />
  </Svg>
);
export const IconStop = (p: P) => (
  <Svg {...p}>
    <rect x="6" y="6" width="12" height="12" rx="2" />
  </Svg>
);
export const IconYouTube = (p: P) => (
  <Svg {...p} stroke="none">
    <path
      fill="currentColor"
      d="M21.6 7.2a2.6 2.6 0 00-1.8-1.8C18.2 5 12 5 12 5s-6.2 0-7.8.4A2.6 2.6 0 002.4 7.2 27 27 0 002 12a27 27 0 00.4 4.8 2.6 2.6 0 001.8 1.8C5.8 19 12 19 12 19s6.2 0 7.8-.4a2.6 2.6 0 001.8-1.8A27 27 0 0022 12a27 27 0 00-.4-4.8zM10 15V9l5.2 3z"
    />
  </Svg>
);
export const IconBell = (p: P) => (
  <Svg {...p}>
    <path d="M6 9a6 6 0 1112 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9zM10 20a2 2 0 004 0" />
  </Svg>
);
export const IconPhoneIn = (p: P) => (
  <Svg {...p}>
    <path d="M7 4h3l1.5 4-2 1.5a11 11 0 005 5l1.5-2 4 1.5v3a2 2 0 01-2 2A16 16 0 015 6a2 2 0 012-2z" />
  </Svg>
);
export const IconCheck = (p: P) => (
  <Svg {...p}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </Svg>
);
export const IconSmile = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M8.5 14.5a4.5 4.5 0 007 0M9 9.5h.01M15 9.5h.01" />
  </Svg>
);
