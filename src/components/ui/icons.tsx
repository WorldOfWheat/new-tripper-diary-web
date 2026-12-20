import type { ReactNode, SVGProps } from "react";

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
    size?: number | string;
}

const TINT = {
    fill: "currentColor",
    stroke: "none",
    opacity: 0.14,
} as const;

function IconBase({
    size = 24,
    children,
    ...props
}: IconProps & { children: ReactNode }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            {...props}
        >
            {children}
        </svg>
    );
}

export function AlertCircle(props: IconProps) {
    return (
        <IconBase {...props}>
            <circle cx="12" cy="12" r="9" />
            <circle cx="12" cy="12" r="6.4" {...TINT} />
            <path d="M12 7.4v5.8" />
            <circle cx="12" cy="16.6" r="1" fill="currentColor" stroke="none" />
        </IconBase>
    );
}

export function AlertTriangle(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M12 3.6 21 19.8a1 1 0 0 1-.9 1.5H3.9a1 1 0 0 1-.9-1.5Z" />
            <path d="M12 8.4 17 17.3H7Z" {...TINT} />
            <path d="M12 9.6v4" />
            <circle cx="12" cy="16.8" r="1" fill="currentColor" stroke="none" />
        </IconBase>
    );
}

export function ArrowLeft(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M20 12H4" />
            <path d="m10 6-6 6 6 6" />
        </IconBase>
    );
}

export function ArrowRight(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M4 12h16" />
            <path d="m14 6 6 6-6 6" />
        </IconBase>
    );
}

export function ArrowUpDown(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M8 20V4" />
            <path d="m4 8 4-4 4 4" />
            <path d="M16 4v16" />
            <path d="m12 16 4 4 4-4" />
        </IconBase>
    );
}

export function BookOpen(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M11.2 6.5C8.9 4.9 5.8 4.5 3 4.8v13.7c2.8-.3 5.9.1 8.2 1.7Z" />
            <path d="M12.8 6.5c2.3-1.6 5.4-2 8.2-1.7v13.7c-2.8-.3-5.9.1-8.2 1.7Z" />
            <path d="M4.9 8c1.8-.1 3.4.2 4.5.8v8.8c-1.1-.6-2.7-.9-4.5-.8Z" {...TINT} />
            <path d="M19.1 8c-1.8-.1-3.4.2-4.5.8v8.8c1.1-.6 2.7-.9 4.5-.8Z" {...TINT} />
            <path d="M12 6.4v14" />
        </IconBase>
    );
}

export function Calendar(props: IconProps) {
    return (
        <IconBase {...props}>
            <rect x="3" y="5" width="18" height="16" rx="3" />
            <rect x="5.2" y="10.8" width="13.6" height="8" rx="1.4" {...TINT} />
            <path d="M3 10h18" />
            <path d="M8 3v4" />
            <path d="M16 3v4" />
            <rect
                x="10.6"
                y="13.2"
                width="2.8"
                height="2.8"
                rx="0.8"
                fill="currentColor"
                stroke="none"
            />
        </IconBase>
    );
}

export function Check(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="m4.5 12.6 4.9 4.9L19.5 6.5" />
        </IconBase>
    );
}

export function CheckCircle(props: IconProps) {
    return (
        <IconBase {...props}>
            <circle cx="12" cy="12" r="9" />
            <circle cx="12" cy="12" r="6.4" {...TINT} />
            <path d="m7.8 12.3 2.9 2.9 5.5-6.2" />
        </IconBase>
    );
}

export function ChevronLeft(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M14.5 5.5 8 12l6.5 6.5" />
        </IconBase>
    );
}

export function ChevronRight(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M9.5 5.5 16 12l-6.5 6.5" />
        </IconBase>
    );
}

export function Clock(props: IconProps) {
    return (
        <IconBase {...props}>
            <circle cx="12" cy="12" r="9" />
            <circle cx="12" cy="12" r="6.4" {...TINT} />
            <path d="M12 7.2V12l3.6 2.2" />
        </IconBase>
    );
}

export function Code2(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M8.5 7 3.5 12l5 5" />
            <path d="m15.5 7 5 5-5 5" />
            <path d="m13.6 4.8-3.2 14.4" />
        </IconBase>
    );
}

export function Compass(props: IconProps) {
    return (
        <IconBase {...props}>
            <circle cx="12" cy="12" r="9" />
            <circle cx="12" cy="12" r="6.4" {...TINT} />
            <path d="M16 8l-2.4 5.6L8 16l2.4-5.6Z" />
            <circle cx="12" cy="12" r="0.9" fill="currentColor" stroke="none" />
        </IconBase>
    );
}

export function Copy(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M9 8V5.5A2.5 2.5 0 0 1 11.5 3h7A2.5 2.5 0 0 1 21 5.5v7a2.5 2.5 0 0 1-2.5 2.5H16" />
            <rect x="3" y="8" width="13" height="13" rx="2.5" />
            <rect x="5.2" y="10.2" width="8.6" height="8.6" rx="1.2" {...TINT} />
        </IconBase>
    );
}

export function Database(props: IconProps) {
    return (
        <IconBase {...props}>
            <ellipse cx="12" cy="5.5" rx="8" ry="3" />
            <ellipse cx="12" cy="5.5" rx="5.5" ry="1.5" {...TINT} />
            <path d="M4 5.5v13c0 1.7 3.6 3 8 3s8-1.3 8-3v-13" />
            <path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" />
        </IconBase>
    );
}

export function Download(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M12 3.5v12" />
            <path d="m7 10.5 5 5 5-5" />
            <path d="M4 17.5v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
        </IconBase>
    );
}

export function Edit3(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M4.2 19.8 5.1 15.5 15.9 4.7a2.1 2.1 0 0 1 3 3L8.1 18.9Z" />
            <path d="m14.3 6.3 3 3" />
            <path d="M5.4 18.2 8 18.8" />
        </IconBase>
    );
}

export function ExternalLink(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M13 5h6v6" />
            <path d="M19 5 10.5 13.5" />
            <path d="M19 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4" />
        </IconBase>
    );
}

export function Eye(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M2.5 12C4.6 7.8 8 5.5 12 5.5s7.4 2.3 9.5 6.5c-2.1 4.2-5.5 6.5-9.5 6.5S4.6 16.2 2.5 12Z" />
            <circle cx="12" cy="12" r="3.3" />
            <circle cx="12" cy="12" r="1.9" {...TINT} />
            <circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none" />
        </IconBase>
    );
}

export function EyeOff(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M2.5 12C4.6 7.8 8 5.5 12 5.5s7.4 2.3 9.5 6.5c-2.1 4.2-5.5 6.5-9.5 6.5S4.6 16.2 2.5 12Z" />
            <path d="M9.4 9.4a3.3 3.3 0 0 0 5.2 5.2" />
            <path d="m3.5 3.5 17 17" />
        </IconBase>
    );
}

export function FileText(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M6.5 3H14l4.5 4.5V20a1.5 1.5 0 0 1-1.5 1.5H6.5A1.5 1.5 0 0 1 5 20V4.5A1.5 1.5 0 0 1 6.5 3Z" />
            <path d="M14 3v4.5h4.5" />
            <path d="M7.5 11h7v7.5h-7Z" {...TINT} />
            <path d="M8.5 12.3h6.5" />
            <path d="M8.5 15.2h6.5" />
            <path d="M8.5 18h4" />
        </IconBase>
    );
}

export function Fingerprint(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M4.8 10.5C6 6.4 8.7 4.3 12 4.3s6 2.1 7.2 6.2" />
            <path d="M4.8 10.5c0 3.9 1.1 6.6 2.6 8.6" />
            <path d="M19.2 10.5c0 3.9-1.1 6.6-2.6 8.6" />
            <path d="M8 12.2a4 4 0 0 1 8 0c0 3-.8 5.5-2.2 7.6" />
            <path d="M8 12.2v1.6c0 2.7.6 4.8 1.6 6.5" />
            <path d="M10.4 12.8a1.6 2 0 0 1 3.2 0c0 2-.4 3.8-1.1 5.4" />
        </IconBase>
    );
}

export function Globe(props: IconProps) {
    return (
        <IconBase {...props}>
            <circle cx="12" cy="12" r="9" />
            <circle cx="12" cy="12" r="6.4" {...TINT} />
            <ellipse cx="12" cy="12" rx="4" ry="9" />
            <path d="M3 12h18" />
        </IconBase>
    );
}

export function HelpCircle(props: IconProps) {
    return (
        <IconBase {...props}>
            <circle cx="12" cy="12" r="9" />
            <circle cx="12" cy="12" r="6.4" {...TINT} />
            <path d="M9.3 9.2a2.8 2.8 0 1 1 4.6 2.2c-1 .8-1.9 1.3-1.9 2.7" />
            <circle cx="12" cy="17.2" r="1" fill="currentColor" stroke="none" />
        </IconBase>
    );
}

export function History(props: IconProps) {
    return (
        <IconBase {...props}>
            <circle cx="12" cy="12" r="5.5" {...TINT} />
            <path d="M4.3 9A8 8 0 1 1 5.6 17.4" />
            <path d="M4 4.8v4.2h4.2" />
            <path d="M12 8.2v4.3l3 1.7" />
        </IconBase>
    );
}

export function Home(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M4 10.5 12 3.5l8 7v8.5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z" />
            <path d="M6.6 11.5 12 6.6l5.4 4.9v6.5h-3.4v-3.8a2 2 0 0 0-4 0V18H6.6Z" {...TINT} />
            <path d="M9.5 21v-4.6a2.5 2.5 0 0 1 5 0V21" />
        </IconBase>
    );
}

export function Image(props: IconProps) {
    return (
        <IconBase {...props}>
            <rect x="3" y="4" width="18" height="16" rx="3" />
            <rect x="5.2" y="6.2" width="13.6" height="11.6" rx="1.4" {...TINT} />
            <path d="m4.5 17.5 4.2-4.6a1 1 0 0 1 1.5 0l2.5 2.8 1.9-2.2a1 1 0 0 1 1.5 0l2.9 3.5" />
            <circle cx="8.5" cy="9" r="1.4" />
        </IconBase>
    );
}

export function Info(props: IconProps) {
    return (
        <IconBase {...props}>
            <circle cx="12" cy="12" r="9" />
            <circle cx="12" cy="12" r="6.4" {...TINT} />
            <path d="M12 11v5.5" />
            <circle cx="12" cy="7.8" r="1" fill="currentColor" stroke="none" />
        </IconBase>
    );
}

export function Key(props: IconProps) {
    return (
        <IconBase {...props}>
            <circle cx="8.5" cy="15.5" r="4.2" />
            <circle cx="8.5" cy="15.5" r="1.8" {...TINT} />
            <path d="m11.6 12.4 8.4-8.4" />
            <path d="m16.5 7.5 3 3" />
            <path d="m14.2 9.8 2.2 2.2" />
        </IconBase>
    );
}

export function KeyRound(props: IconProps) {
    return (
        <IconBase {...props}>
            <circle cx="8.5" cy="8.5" r="5" />
            <circle cx="8.5" cy="8.5" r="2.2" {...TINT} />
            <path d="m12.2 12.2 8.3 8.3" />
            <path d="m15.8 15.8 3-3" />
            <path d="m18.4 18.4 2.2-2.2" />
        </IconBase>
    );
}

export function Languages(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M3 17.5 7.2 6l4.3 11.5" />
            <path d="M4.7 13.5h5.2" />
            <path d="M16.8 5.5v2.2" />
            <path d="M13 9h7.5" />
            <path d="M17 9c0 3.2-1.7 6-4.5 8.4" />
            <path d="M17 9c0 3.2 1.7 6 4.5 8.4" />
        </IconBase>
    );
}

export function Layers(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M12 3.5 20.5 8 12 12.5 3.5 8Z" />
            <path d="M6.5 9.3 12 12.1l5.5-2.8-.1 2.6L12 14.7 6.6 11.9Z" {...TINT} />
            <path d="m3.5 12 8.5 4.5 8.5-4.5" />
            <path d="m3.5 16 8.5 4.5 8.5-4.5" />
        </IconBase>
    );
}

export function Loader2(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M12 3.5A8.5 8.5 0 1 1 4.2 8.4" />
        </IconBase>
    );
}

export function LogIn(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M14 3.5h4A2.5 2.5 0 0 1 20.5 6v12a2.5 2.5 0 0 1-2.5 2.5h-4" />
            <path d="M3.5 12h10.2" />
            <path d="m9.5 7.5 4.5 4.5-4.5 4.5" />
        </IconBase>
    );
}

export function LogOut(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M9.5 3.5H6A2.5 2.5 0 0 0 3.5 6v12A2.5 2.5 0 0 0 6 20.5h3.5" />
            <path d="M10 12h10.5" />
            <path d="m16.5 7.5 4.5 4.5-4.5 4.5" />
        </IconBase>
    );
}

export function Mail(props: IconProps) {
    return (
        <IconBase {...props}>
            <rect x="3" y="5" width="18" height="14" rx="3" />
            <rect x="5.2" y="7.2" width="13.6" height="9.6" rx="1.2" {...TINT} />
            <path d="m4.8 7.5 6.2 5.3a1.5 1.5 0 0 0 2 0l6.2-5.3" />
        </IconBase>
    );
}

export function Menu(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M4 7h16" />
            <path d="M4 12h16" />
            <path d="M4 17h16" />
        </IconBase>
    );
}

export function MessageCircle(props: IconProps) {
    const bubble =
        "M20.5 11.3c0 4.3-3.8 7.7-8.5 7.7-1.2 0-2.4-.2-3.4-.6L4 20.5l1.4-3.6C4.4 15.5 3.5 13.5 3.5 11.3 3.5 7 7.3 3.6 12 3.6s8.5 3.4 8.5 7.7Z";
    return (
        <IconBase {...props}>
            <path d={bubble} />
            <path
                d="M18 11.2c0 3.2-2.7 5.7-6 5.7-1 0-1.9-.2-2.7-.5l-2.7 1 .9-2.3a5.3 5.3 0 0 1-1.2-3.4c0-3.2 2.7-5.7 6-5.7s5.7 2.5 5.7 5.2Z"
                {...TINT}
            />
            <circle cx="8.6" cy="11.4" r="0.9" fill="currentColor" stroke="none" />
            <circle cx="12" cy="11.4" r="0.9" fill="currentColor" stroke="none" />
            <circle cx="15.4" cy="11.4" r="0.9" fill="currentColor" stroke="none" />
        </IconBase>
    );
}

export function Moon(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M20.2 14.8A8.8 8.8 0 0 1 9.2 3.8a9 9 0 1 0 11 11Z" />
            <path d="M16.6 12.9A6.2 6.2 0 0 1 11.1 7.4a6.5 6.5 0 1 0 5.5 5.5Z" {...TINT} />
        </IconBase>
    );
}

export function Pencil(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M15.8 4.2a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" />
            <path d="m13.5 6.5 4 4" />
            <path d="M4.5 21h15" />
        </IconBase>
    );
}

export function Plus(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M12 4.5v15" />
            <path d="M4.5 12h15" />
        </IconBase>
    );
}

export function RefreshCw(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M20 4.5v5h-5" />
            <path d="M20 9.5A8 8 0 0 0 5.3 8.2" />
            <path d="M4 19.5v-5h5" />
            <path d="M4 14.5a8 8 0 0 0 14.7 1.3" />
        </IconBase>
    );
}

export function ScrollText(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M7 4.5h9.5A2.5 2.5 0 0 1 19 7v10.5a2 2 0 0 0 2 2H8a3 3 0 0 1-3-3V6.5" />
            <path d="M7 4.5a2 2 0 0 0 0 4h2.5" />
            <path d="M9.5 10.2h5.5v6.2H9.5Z" {...TINT} />
            <path d="M9.5 11.2h5.5" />
            <path d="M9.5 13.6h5.5" />
            <path d="M9.5 16h3.5" />
        </IconBase>
    );
}

export function Search(props: IconProps) {
    return (
        <IconBase {...props}>
            <circle cx="10.8" cy="10.8" r="6.8" />
            <circle cx="10.8" cy="10.8" r="4.4" {...TINT} />
            <path d="m16 16 4.5 4.5" />
        </IconBase>
    );
}

export function Share2(props: IconProps) {
    return (
        <IconBase {...props}>
            <circle cx="18" cy="5.5" r="2.2" />
            <circle cx="6" cy="12" r="2.2" />
            <circle cx="18" cy="18.5" r="2.2" />
            <circle cx="18" cy="5.5" r="0.7" fill="currentColor" stroke="none" />
            <circle cx="6" cy="12" r="0.7" fill="currentColor" stroke="none" />
            <circle cx="18" cy="18.5" r="0.7" fill="currentColor" stroke="none" />
            <path d="m8 11 7.9-4.5" />
            <path d="m8 13 7.9 4.5" />
        </IconBase>
    );
}

export function Shield(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M12 3.2 19.5 6v5.7c0 4.6-3 7.9-7.5 9.1-4.5-1.2-7.5-4.5-7.5-9.1V6Z" />
            <path d="M12 5.9 16.8 7.8v3.9c0 3-1.8 5.3-4.8 6.4-3-1.1-4.8-3.4-4.8-6.4V7.8Z" {...TINT} />
        </IconBase>
    );
}

export function Smartphone(props: IconProps) {
    return (
        <IconBase {...props}>
            <rect x="6.5" y="2.8" width="11" height="18.4" rx="3" />
            <rect x="8.7" y="4.8" width="6.6" height="12.4" rx="1.2" {...TINT} />
            <path d="M10.5 5.5h3" />
            <path d="M11 18.5h2" />
        </IconBase>
    );
}

export function Sparkles(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M10 3c.5 3.2 2.3 5 5.5 5.5-3.2.5-5 2.3-5.5 5.5-.5-3.2-2.3-5-5.5-5.5C7.7 8 9.5 6.2 10 3Z" />
            <path
                d="M10 5.1c.3 2 1.4 3.1 3.4 3.4-2 .3-3.1 1.4-3.4 3.4-.3-2-1.4-3.1-3.4-3.4C8.6 8.2 9.7 7.1 10 5.1Z"
                {...TINT}
            />
            <path d="M18 3.2c.2 1.4 1 2.2 2.4 2.4-1.4.2-2.2 1-2.4 2.4-.2-1.4-1-2.2-2.4-2.4 1.4-.2 2.2-1 2.4-2.4Z" />
            <path d="M18 14.2c.3 1.8 1.2 2.7 3 3-1.8.3-2.7 1.2-3 3-.3-1.8-1.2-2.7-3-3 1.8-.3 2.7-1.2 3-3Z" />
        </IconBase>
    );
}

export function Star(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="m12 3 2.5 6.4 6.7.2-5.1 4 1.8 6.6L12 16.6 6.1 20.2l1.8-6.6-5.1-4 6.7-.2Z" />
        </IconBase>
    );
}

export function Sun(props: IconProps) {
    return (
        <IconBase {...props}>
            <circle cx="12" cy="12" r="3.6" />
            <circle cx="12" cy="12" r="2.2" {...TINT} />
            <path d="M12 2.5v2" />
            <path d="M12 19.5v2" />
            <path d="M2.5 12h2" />
            <path d="M19.5 12h2" />
            <path d="m5.3 5.3 1.4 1.4" />
            <path d="m17.3 17.3 1.4 1.4" />
            <path d="m18.7 5.3-1.4 1.4" />
            <path d="m6.7 17.3-1.4 1.4" />
        </IconBase>
    );
}

export function Tag(props: IconProps) {
    const tag =
        "M4 4h7.8a1.8 1.8 0 0 1 1.3.5l7.9 7.9a1.8 1.8 0 0 1 0 2.6l-5.2 5.2a1.8 1.8 0 0 1-2.6 0L4 12.1Z";
    return (
        <IconBase {...props}>
            <path d={tag} />
            <path
                d="M5.7 5.7h5.3l7.6 7.6-4.1 4.1L5.7 9.8Z"
                {...TINT}
            />
            <circle cx="8" cy="8.5" r="1.4" />
            <circle cx="8" cy="8.5" r="0.7" fill="currentColor" stroke="none" />
        </IconBase>
    );
}

export function Trash(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M5.5 7h13l-.8 12.3a2 2 0 0 1-2 1.7H8.3a2 2 0 0 1-2-1.7Z" />
            <path d="M7.1 9h9.8l-.6 9.4H7.7Z" {...TINT} />
            <path d="M3.5 7h17" />
            <path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7" />
        </IconBase>
    );
}

export function Trash2(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M5.5 7h13l-.8 12.3a2 2 0 0 1-2 1.7H8.3a2 2 0 0 1-2-1.7Z" />
            <path d="M7.1 9h9.8l-.6 9.4H7.7Z" {...TINT} />
            <path d="M3.5 7h17" />
            <path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7" />
            <path d="M10 10.6v5.4" />
            <path d="M14 10.6v5.4" />
        </IconBase>
    );
}

export function Upload(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M12 16V4" />
            <path d="m7 9 5-5 5 5" />
            <path d="M4 16.5v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
        </IconBase>
    );
}

export function User(props: IconProps) {
    return (
        <IconBase {...props}>
            <circle cx="12" cy="8" r="3.6" />
            <circle cx="12" cy="8" r="2.1" {...TINT} />
            <path d="M4.5 20.5a7.5 7.5 0 0 1 15 0" />
            <path d="M6.8 20.5a5.2 5.2 0 0 1 10.4 0Z" {...TINT} />
        </IconBase>
    );
}

export function UserCheck(props: IconProps) {
    return (
        <IconBase {...props}>
            <circle cx="9.5" cy="8" r="3.4" />
            <circle cx="9.5" cy="8" r="2" {...TINT} />
            <path d="M2.5 20.5a7 7 0 0 1 14 0" />
            <path d="M4.7 20.5a4.8 4.8 0 0 1 9.6 0Z" {...TINT} />
            <path d="m15.2 14 2.3 2.3 4.2-5" />
        </IconBase>
    );
}

export function UserPlus(props: IconProps) {
    return (
        <IconBase {...props}>
            <circle cx="9.5" cy="8" r="3.4" />
            <circle cx="9.5" cy="8" r="2" {...TINT} />
            <path d="M2.5 20.5a7 7 0 0 1 14 0" />
            <path d="M4.7 20.5a4.8 4.8 0 0 1 9.6 0Z" {...TINT} />
            <path d="M18.8 6v6" />
            <path d="M15.8 9h6" />
        </IconBase>
    );
}

export function Users(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="M15.4 5.4a3.2 3.2 0 0 1 0 6.2" />
            <path d="M16 13.5a6 6 0 0 1 5.5 6.5" />
            <circle cx="9" cy="8" r="3.3" />
            <circle cx="9" cy="8" r="2" {...TINT} />
            <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
            <path d="M4.7 20a4.3 4.3 0 0 1 8.6 0Z" {...TINT} />
        </IconBase>
    );
}

export function UserX(props: IconProps) {
    return (
        <IconBase {...props}>
            <circle cx="9.5" cy="8" r="3.4" />
            <circle cx="9.5" cy="8" r="2" {...TINT} />
            <path d="M2.5 20.5a7 7 0 0 1 14 0" />
            <path d="M4.7 20.5a4.8 4.8 0 0 1 9.6 0Z" {...TINT} />
            <path d="m17 9 4 4" />
            <path d="m21 9-4 4" />
        </IconBase>
    );
}

export function X(props: IconProps) {
    return (
        <IconBase {...props}>
            <path d="m6 6 12 12" />
            <path d="M18 6 6 18" />
        </IconBase>
    );
}
