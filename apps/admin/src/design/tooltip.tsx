import {
  Children,
  cloneElement,
  Fragment,
  isValidElement,
  type MouseEventHandler,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Icon } from "./ui.js";
import "./tooltip.css";

type Placement = "top" | "bottom" | "left" | "right";

const OPEN_DELAY_MS = 300;
const CLOSE_DELAY_MS = 150;
const GAP = 8;
const OPPOSITE: Record<Placement, Placement> = {
  top: "bottom",
  bottom: "top",
  left: "right",
  right: "left",
};

function position(anchor: DOMRect, tip: HTMLElement, preferred: Placement): void {
  const { width, height } = tip.getBoundingClientRect();
  const room = {
    top: anchor.top,
    bottom: window.innerHeight - anchor.bottom,
    left: anchor.left,
    right: window.innerWidth - anchor.right,
  };
  const fits = (side: Placement) =>
    room[side] >= (side === "top" || side === "bottom" ? height : width) + 2 * GAP;
  const sides: Placement[] = [preferred, OPPOSITE[preferred], "bottom", "top", "right", "left"];
  const side = sides.find(fits) ?? preferred;
  const centerX = anchor.left + (anchor.width - width) / 2;
  const centerY = anchor.top + (anchor.height - height) / 2;
  const left =
    side === "left" ? anchor.left - width - GAP : side === "right" ? anchor.right + GAP : centerX;
  const top =
    side === "top" ? anchor.top - height - GAP : side === "bottom" ? anchor.bottom + GAP : centerY;
  tip.dataset.placement = side;
  tip.style.left = `${Math.max(GAP, Math.min(left, window.innerWidth - width - GAP))}px`;
  tip.style.top = `${Math.max(GAP, Math.min(top, window.innerHeight - height - GAP))}px`;
}

type TriggerProps = {
  "aria-describedby"?: string;
  disabled?: boolean;
  children?: ReactNode;
  onClick?: MouseEventHandler<HTMLElement>;
};

type TooltipProps = {
  readonly content: string;
  readonly children: ReactNode;
  readonly placement?: Placement;
};

function TooltipSurface({
  children,
  content,
  placement = "top",
  activatesOnClick = false,
}: TooltipProps & { readonly activatesOnClick?: boolean }) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const hovered = useRef(false);
  const focused = useRef(false);
  const pinned = useRef(false);
  const tooltipId = useId();

  const dismiss = useCallback(() => {
    window.clearTimeout(timer.current);
    pinned.current = false;
    setOpen(false);
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const tip = tipRef.current;
    if (!open || anchor === null || tip === null) return;
    const update = () => position(anchor.getBoundingClientRect(), tip, placement);
    update();
    const visibility = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting === false) dismiss();
    });
    visibility.observe(anchor);
    const size = new ResizeObserver(update);
    size.observe(anchor);
    size.observe(tip);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Let Escape dismiss this surface before any enclosing Admin dialog.
      event.stopPropagation();
      dismiss();
    };
    const onPointer = (event: PointerEvent) => {
      const target = event.target;
      if (
        pinned.current &&
        target instanceof Node &&
        !anchor.contains(target) &&
        !tip.contains(target)
      ) {
        dismiss();
      }
    };
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onPointer, true);
    return () => {
      visibility.disconnect();
      size.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onPointer, true);
    };
  }, [open, placement, dismiss]);

  const described = (trigger: React.ReactElement<TriggerProps>) =>
    cloneElement(trigger, {
      "aria-describedby": [trigger.props["aria-describedby"], tooltipId].filter(Boolean).join(" "),
      onClick: (event: React.MouseEvent<HTMLElement>) => {
        trigger.props.onClick?.(event);
        if (!activatesOnClick || pinned.current) {
          dismiss();
        } else if (!event.defaultPrevented) {
          pinned.current = true;
          window.clearTimeout(timer.current);
          setOpen(true);
        }
      },
    });
  let trigger = children;
  let disabled = false;
  if (isValidElement<TriggerProps>(children) && children.type !== Fragment) {
    disabled = children.props.disabled === true;
    if (children.type === "label") {
      trigger = cloneElement(
        children,
        {},
        Children.map(children.props.children, (child) => {
          if (!isValidElement<TriggerProps>(child) || child.type !== "input") return child;
          disabled ||= child.props.disabled === true;
          return described(child);
        }),
      );
    } else {
      trigger = described(children);
    }
  }

  const scheduleClose = () => {
    window.clearTimeout(timer.current);
    if (!hovered.current && !focused.current && !pinned.current) {
      timer.current = window.setTimeout(dismiss, CLOSE_DELAY_MS);
    }
  };

  return (
    /* biome-ignore lint/a11y/noStaticElementInteractions: the wrapper tracks hover/focus across the trigger and portal */
    <span
      ref={anchorRef}
      className={`pcms-tooltip-anchor${disabled ? " pcms-tooltip-anchor--disabled" : ""}`}
      tabIndex={disabled ? 0 : undefined}
      aria-describedby={disabled ? tooltipId : undefined}
      onPointerEnter={(event) => {
        if (event.pointerType === "touch") return;
        hovered.current = true;
        window.clearTimeout(timer.current);
        if (!open) timer.current = window.setTimeout(() => setOpen(true), OPEN_DELAY_MS);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "touch") return;
        hovered.current = false;
        scheduleClose();
      }}
      onFocus={() => {
        focused.current = true;
        window.clearTimeout(timer.current);
        setOpen(true);
      }}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        focused.current = false;
        pinned.current = false;
        scheduleClose();
      }}
    >
      {trigger}
      {open ? (
        createPortal(
          <span
            ref={tipRef}
            id={tooltipId}
            role="tooltip"
            className="pcms-tooltip pcms-tooltip--hoverable"
          >
            {content}
          </span>,
          document.body,
        )
      ) : (
        <span id={tooltipId} role="tooltip" hidden>
          {content}
        </span>
      )}
    </span>
  );
}

export function Tooltip(props: TooltipProps) {
  return <TooltipSurface {...props} />;
}

export function InlineHelp(props: { readonly label: string; readonly content: string }) {
  return (
    <TooltipSurface content={props.content} activatesOnClick>
      <button type="button" className="pcms-iconbtn pcms-inline-help" aria-label={props.label}>
        <Icon name="help" />
      </button>
    </TooltipSurface>
  );
}
