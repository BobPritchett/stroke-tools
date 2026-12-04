import type { ReactElement, ReactNode } from "react";

import {
  Popover,
  PopoverArrow,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
} from "@ui-sdk/react/popover";
import {
  Toolbar,
  ToolbarButton,
  ToolbarGroup,
  ToolbarSeparator,
} from "@ui-sdk/react/toolbar";
import {
  Tooltip,
  TooltipArrow,
  TooltipContent,
  TooltipShortcut,
  TooltipTrigger,
} from "@ui-sdk/react/tooltip";

export {
  Popover,
  PopoverArrow,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
  Toolbar,
  ToolbarButton,
  ToolbarGroup,
  ToolbarSeparator,
  Tooltip,
  TooltipArrow,
  TooltipContent,
  TooltipShortcut,
  TooltipTrigger,
};

export interface UiTooltipProps {
  readonly label: ReactNode;
  readonly shortcut?: string;
  readonly side?: "top" | "bottom" | "left" | "right";
  readonly children: ReactElement;
}

/** Accessible hover/focus tooltip powered by @ui-sdk/react/tooltip. */
export function UiTooltip({ label, shortcut, side = "bottom", children }: UiTooltipProps) {
  return (
    <Tooltip delay={260} closeDelay={60} {...(shortcut ? { shortcut } : {})}>
      <TooltipTrigger render={children} />
      <TooltipContent className="ui-tooltip" side={side} sideOffset={7} collisionPadding={10}>
        <span>{label}</span>
        {shortcut ? <TooltipShortcut className="ui-tooltip-shortcut" /> : null}
        <TooltipArrow className="ui-tooltip-arrow" />
      </TooltipContent>
    </Tooltip>
  );
}

export interface HelpTooltipProps {
  readonly label: string;
  readonly content: string;
  readonly side?: "top" | "bottom" | "left" | "right";
}

/** Crisp (?) help trigger with a styled floating tooltip instead of native browser title attributes. */
export function HelpTooltip({ label, content, side = "left" }: HelpTooltipProps) {
  return (
    <Tooltip delay={120} closeDelay={80} toggleable>
      <TooltipTrigger
        type="button"
        className="control-help"
        aria-label={`${label}: ${content}`}
        onClick={(event) => event.preventDefault()}
      >
        ?
      </TooltipTrigger>
      <TooltipContent className="ui-tooltip ui-tooltip-help" side={side} sideOffset={8} collisionPadding={12}>
        <span>{content}</span>
        <TooltipArrow className="ui-tooltip-arrow" />
      </TooltipContent>
    </Tooltip>
  );
}
