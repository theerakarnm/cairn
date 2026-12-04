// Line icons from the mockups: 16x16 grid, 1.6 stroke, square ends.
const ICON_PATHS = {
  eye: "M1.5 8 C4 3.5 12 3.5 14.5 8 C12 12.5 4 12.5 1.5 8 Z M8 6 V10",
} as const;

export type IconName = keyof typeof ICON_PATHS;

type IconProps = { name: IconName; size?: number; strokeWidth?: number };

export function Icon({ name, size = 18, strokeWidth = 1.6 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      className="flex-none"
    >
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}
