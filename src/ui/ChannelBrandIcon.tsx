import { type ReactNode } from "react";
import { platformToFamilyId } from "../core/entity-scope.ts";

export interface ChannelBrandIconProps {
  readonly familyOrChannel: string;
  readonly size?: "sm" | "md" | "lg";
}

const SIZE_PX: Readonly<Record<"sm" | "md" | "lg", number>> = {
  sm: 20,
  md: 38,
  lg: 46,
};

const RADIUS_PX: Readonly<Record<"sm" | "md" | "lg", number>> = {
  sm: 6,
  md: 11,
  lg: 13,
};

export function ChannelBrandIcon(props: ChannelBrandIconProps): ReactNode {
  const { familyOrChannel, size = "md" } = props;
  const family = platformToFamilyId(familyOrChannel);
  const px = SIZE_PX[size];
  const radius = RADIUS_PX[size];

  if (family === "substack") {
    return (
      <span
        className={`zp-brand-icon ${size}`}
        style={{ width: px, height: px, borderRadius: radius, background: "#FF6719", color: "#FFFFFF" }}
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" width={Math.round(px * 0.56)} height={Math.round(px * 0.56)} fill="currentColor">
          <path d="M5.5 4.8h13v2.3h-13V4.8zm0 4.3h13v2.3h-13V9.1zm0 4.3h13v6.8L12 16.5l-6.5 3.7v-6.8z" />
        </svg>
      </span>
    );
  }

  if (family === "x") {
    return (
      <span
        className={`zp-brand-icon ${size}`}
        style={{ width: px, height: px, borderRadius: radius, background: "#0F1419", color: "#FFFFFF" }}
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" width={Math.round(px * 0.54)} height={Math.round(px * 0.54)} fill="currentColor">
          <path d="M17.53 4.8h2.45l-5.35 6.12 6.3 8.32h-4.93l-3.86-5.05-4.42 5.05H5.26l5.72-6.54L4.95 4.8h5.06l3.49 4.62L17.53 4.8zm-.86 12.97h1.36L9.24 6.19H7.78l8.89 11.58z" />
        </svg>
      </span>
    );
  }

  if (family === "linkedin") {
    return (
      <span
        className={`zp-brand-icon ${size}`}
        style={{ width: px, height: px, borderRadius: radius, background: "#0A66C2", color: "#FFFFFF" }}
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" width={Math.round(px * 0.58)} height={Math.round(px * 0.58)} fill="currentColor">
          <path d="M6.94 8.5H4.12V19.5h2.82V8.5zM5.53 4.2a1.64 1.64 0 1 0 0 3.28 1.64 1.64 0 0 0 0-3.28zM19.88 13.18c0-3.04-1.62-4.46-3.79-4.46-1.75 0-2.53.96-2.96 1.64V8.5h-2.82c.04.8 0 11 0 11h2.82v-6.14c0-.33.02-.66.12-.89.27-.66.88-1.34 1.9-1.34 1.34 0 1.88 1.02 1.88 2.52v5.85h2.85v-6.32z" />
        </svg>
      </span>
    );
  }

  if (family === "bsky") {
    return (
      <span
        className={`zp-brand-icon ${size}`}
        style={{ width: px, height: px, borderRadius: radius, background: "#0285FF", color: "#FFFFFF" }}
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" width={Math.round(px * 0.58)} height={Math.round(px * 0.58)} fill="currentColor">
          <path d="M12 10.8c-1.08-2.1-4.04-6.02-6.78-7.96C2.58 1 1.57 1.3 1 1.56c-.74.34-.88 1.48-.7 2.16.18.68.96 5.54 1.6 6.36.8 1.04 2.75 1.38 4.68 1.2-2.94.5-5.54 1.72-2.12 5.34 3.74 3.88 5.22-.86 7.54-3.72 2.32 2.86 3.6 7.46 7.54 3.72 3.42-3.62.82-4.84-2.12-5.34 1.93.18 3.88-.16 4.68-1.2.64-.82 1.42-5.68 1.6-6.36.18-.68.04-1.82-.7-2.16-.57-.26-1.58-.56-4.22 1.28-2.74 1.94-5.7 5.86-6.78 7.96z" />
        </svg>
      </span>
    );
  }

  if (family === "threads") {
    return (
      <span
        className={`zp-brand-icon ${size}`}
        style={{ width: px, height: px, borderRadius: radius, background: "#101010", color: "#FFFFFF" }}
        aria-hidden="true"
      >
        <svg
          viewBox="0 0 24 24"
          width={Math.round(px * 0.58)}
          height={Math.round(px * 0.58)}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M16.2 12.2c0 2.3-1.5 3.8-3.7 3.8-2.1 0-3.5-1.3-3.5-3.1 0-1.8 1.4-3 3.5-3 1.4 0 2.7.5 3.7 1.4" />
          <path d="M15.9 9.2C15.4 7.3 14 6.2 12 6.2c-3.5 0-6 2.6-6 6s2.5 5.8 6.2 5.8c2.9 0 5.3-1.4 5.8-3.8.4-1.9-.6-3.7-2.4-4.5" />
        </svg>
      </span>
    );
  }

  if (family === "instagram") {
    return (
      <span
        className={`zp-brand-icon ${size}`}
        style={{
          width: px,
          height: px,
          borderRadius: radius,
          background: "linear-gradient(135deg, #F58529 0%, #DD2A7B 52%, #8134AF 100%)",
          color: "#FFFFFF",
        }}
        aria-hidden="true"
      >
        <svg
          viewBox="0 0 24 24"
          width={Math.round(px * 0.58)}
          height={Math.round(px * 0.58)}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <rect x="3.5" y="3.5" width="17" height="17" rx="5" />
          <circle cx="12" cy="12" r="4" />
          <circle cx="17.2" cy="6.8" r="1.1" fill="currentColor" stroke="none" />
        </svg>
      </span>
    );
  }

  if (family === "medium") {
    return (
      <span
        className={`zp-brand-icon ${size}`}
        style={{ width: px, height: px, borderRadius: radius, background: "#14171A", color: "#FFFFFF" }}
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" width={Math.round(px * 0.62)} height={Math.round(px * 0.62)} fill="currentColor">
          <ellipse cx="7.4" cy="12" rx="4.2" ry="4.5" />
          <ellipse cx="14.6" cy="12" rx="2.1" ry="4.2" />
          <ellipse cx="18.6" cy="12" rx="0.85" ry="3.7" />
        </svg>
      </span>
    );
  }

  if (family === "reddit") {
    return (
      <span
        className={`zp-brand-icon ${size}`}
        style={{ width: px, height: px, borderRadius: radius, background: "#FF4500", color: "#FFFFFF" }}
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" width={Math.round(px * 0.6)} height={Math.round(px * 0.6)} fill="currentColor">
          <circle cx="12" cy="13.2" r="6.3" fill="none" stroke="currentColor" strokeWidth="2" />
          <circle cx="9.7" cy="12.4" r="1.1" />
          <circle cx="14.3" cy="12.4" r="1.1" />
          <path d="M9.6 15.6c.7.6 1.5.9 2.4.9s1.7-.3 2.4-.9" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          <path d="M12 6.9l1.4-3 3 .7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="17.5" cy="4.9" r="1.3" />
        </svg>
      </span>
    );
  }

  if (family === "farcaster") {
    return (
      <span
        className={`zp-brand-icon ${size}`}
        style={{ width: px, height: px, borderRadius: radius, background: "#855DCD", color: "#FFFFFF" }}
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" width={Math.round(px * 0.58)} height={Math.round(px * 0.58)} fill="currentColor">
          <path d="M6.4 4.5h11.2v2.4h1.6v2.3h-1.4v8.1h1.2v2.2h-5.2v-2.2h1.2v-4.8c0-1.7-1.3-3-3-3s-3 1.3-3 3v4.8h1.2v2.2H5v-2.2h1.2V9.2H4.8V6.9h1.6V4.5z" />
        </svg>
      </span>
    );
  }

  if (family === "fb") {
    return (
      <span
        className={`zp-brand-icon ${size}`}
        style={{ width: px, height: px, borderRadius: radius, background: "#1877F2", color: "#FFFFFF" }}
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" width={Math.round(px * 0.56)} height={Math.round(px * 0.56)} fill="currentColor">
          <path d="M13.6 20v-7.2h2.4l.36-2.8H13.6V8.2c0-.8.23-1.36 1.4-1.36h1.48V4.33c-.26-.03-1.14-.11-2.16-.11-2.14 0-3.6 1.3-3.6 3.7v2.08H8.3v2.8h2.42V20h2.88z" />
        </svg>
      </span>
    );
  }

  return (
    <span
      className={`zp-brand-icon ${size}`}
      style={{ width: px, height: px, borderRadius: radius, background: "#2E6FA6", color: "#FFFFFF", fontWeight: 700, fontSize: Math.round(px * 0.38) }}
      aria-hidden="true"
    >
      {family.slice(0, 2).toUpperCase()}
    </span>
  );
}
