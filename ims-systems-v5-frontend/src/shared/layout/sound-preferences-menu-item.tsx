import { Volume2, VolumeX } from "lucide-react";
import { DropdownMenuItem } from "@/shared/components/ui/dropdown-menu";
import { celebrate, useCelebratePreferences } from "@/shared/celebrate";

/**
 * Sounds switch + volume for completion moments, inside the account menu.
 * Selecting the row toggles sounds without closing the menu.
 */
export function SoundPreferencesMenuItem() {
  const soundOn = useCelebratePreferences((s) => s.soundOn);
  const volume = useCelebratePreferences((s) => s.volume);
  const setSoundOn = useCelebratePreferences((s) => s.setSoundOn);
  const setVolume = useCelebratePreferences((s) => s.setVolume);

  return (
    <>
      <DropdownMenuItem
        role="menuitemcheckbox"
        aria-checked={soundOn}
        onSelect={(event) => {
          event.preventDefault();
          const next = !soundOn;
          setSoundOn(next);
          if (next) celebrate.sound("pip");
        }}
      >
        {soundOn ? <Volume2 /> : <VolumeX />}
        <span className="flex-1">Sounds</span>
        <span
          aria-hidden
          className={
            soundOn
              ? "relative h-4 w-7 rounded-full bg-primary transition-colors"
              : "relative h-4 w-7 rounded-full bg-border transition-colors"
          }
        >
          <span
            className={
              soundOn
                ? "absolute top-0.5 left-3.5 size-3 rounded-full bg-primary-foreground transition-[left]"
                : "absolute top-0.5 left-0.5 size-3 rounded-full bg-surface transition-[left]"
            }
          />
        </span>
      </DropdownMenuItem>
      {soundOn ? (
        <div className="flex items-center gap-2 px-2 pb-1.5 pl-8">
          <label
            htmlFor="ims-sound-volume"
            className="text-[0.6875rem] text-muted-foreground"
          >
            Volume
          </label>
          <input
            id="ims-sound-volume"
            type="range"
            min={0}
            max={100}
            value={Math.round(volume * 100)}
            className="h-1 flex-1 accent-[var(--primary)]"
            // Keep arrow keys on the slider instead of moving menu focus.
            onKeyDown={(event) => event.stopPropagation()}
            onChange={(event) => setVolume(Number(event.target.value) / 100)}
            onPointerUp={() => celebrate.sound("pip")}
            onKeyUp={() => celebrate.sound("pip")}
          />
        </div>
      ) : null}
    </>
  );
}
