import React from "react";
import { LayoutGrid, LogOut, Maximize, Minimize, Moon, NotebookPen, Plug, Settings, Sun, Unplug, type LucideIcon } from "lucide-react";
import { cn } from "../utils";

export interface HeaderControlsProps {
  uiConnected: boolean;
  onToggleConnect: () => void;
  rigctldRunning: boolean;
  onOpenSettings: () => void;
  onOpenNotes: () => void;
  isEditMode: boolean;
  onToggleEditMode: () => void;
  isFullscreenActive?: boolean;
  // Phone-only (wake lock): the button is hidden when omitted.
  onToggleFullscreen?: () => void;
  // Desktop app only (issue #135): native window full screen, no wake lock.
  // The button is hidden when omitted.
  isWindowFullscreen?: boolean;
  onToggleWindowFullscreen?: () => void;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  onLogout: () => void;
  callsign: string;
}

function IconButton({ label, icon: Icon, onClick, tone }: { label: string; icon: LucideIcon; onClick: () => void; tone?: string }) {
  return (
    <button type="button" onClick={onClick} title={label} aria-label={label} className={cn("p-1.5 rounded transition-all hover:bg-ink/10", tone ?? "text-muted hover:text-ink")}>
      <Icon size={14} />
    </button>
  );
}

/** Every app-level action, in the top bar of both layouts. Wraps to two rows on a phone. */
function HeaderControls({
  uiConnected, onToggleConnect, rigctldRunning, onOpenSettings, onOpenNotes, isEditMode, onToggleEditMode,
  isFullscreenActive, onToggleFullscreen, isWindowFullscreen, onToggleWindowFullscreen,
  theme, onToggleTheme, onLogout, callsign,
}: HeaderControlsProps) {
  return (
    <div className="flex flex-wrap items-center justify-end max-w-[6.75rem] sm:max-w-none" data-testid="header-controls">
      <IconButton
        label={uiConnected ? "Disconnect" : "Connect"}
        icon={uiConnected ? Unplug : Plug}
        onClick={onToggleConnect}
        tone={uiConnected ? "text-red-500" : "text-emerald-500"}
      />
      <IconButton label="Settings" icon={Settings} onClick={onOpenSettings} tone={rigctldRunning ? "text-emerald-500" : "text-red-500"} />
      <IconButton label={isEditMode ? "Exit Layout Editor" : "Edit Layout"} icon={LayoutGrid} onClick={onToggleEditMode} tone={isEditMode ? "text-emerald-400 bg-emerald-500/10" : undefined} />
      <IconButton label="Notes and changelog" icon={NotebookPen} onClick={onOpenNotes} />
      {onToggleFullscreen && (
        <IconButton label={isFullscreenActive ? "Exit Full Screen" : "Full Screen & Stay Awake"} icon={isFullscreenActive ? Minimize : Maximize} onClick={onToggleFullscreen} />
      )}
      {onToggleWindowFullscreen && (
        <IconButton label={isWindowFullscreen ? "Exit Full Screen" : "Full Screen"} icon={isWindowFullscreen ? Minimize : Maximize} onClick={onToggleWindowFullscreen} />
      )}
      <IconButton label={theme === "dark" ? "Light Theme" : "Dark Theme"} icon={theme === "dark" ? Sun : Moon} onClick={onToggleTheme} />
      <IconButton label={`Sign out (${callsign})`} icon={LogOut} onClick={onLogout} tone="text-muted hover:text-red-400" />
    </div>
  );
}

export default React.memo(HeaderControls);
