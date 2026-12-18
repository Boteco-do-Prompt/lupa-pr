import type { ServiceState } from '../service/types.ts';
import logo from '../../assets/logo.svg';
import active from '../../assets/tray/active.svg';
import error from '../../assets/tray/error.svg';
import offline from '../../assets/tray/offline.svg';
import paused from '../../assets/tray/paused.svg';
import running from '../../assets/tray/running.svg';
import waiting from '../../assets/tray/waiting.svg';

export type Mood = 'happy' | 'looking' | 'sleeping' | 'drowsy' | 'dizzy' | 'sad';

const moods: Record<Mood, string> = { happy: active, looking: running, sleeping: paused, drowsy: waiting, dizzy: error, sad: offline };

export const serviceMood: Record<ServiceState, Mood> = {
  idle: 'happy',
  checking: 'looking',
  reviewing: 'looking',
  paused: 'sleeping',
  error: 'dizzy',
  disconnected: 'sad',
  'off-hours': 'drowsy',
};

export function Mascot({ mood, className }: { mood: Mood; className?: string }) {
  return <img src={moods[mood]} alt="" aria-hidden="true" draggable={false} className={className} />;
}

export function Logo({ className }: { className?: string }) {
  return <img src={logo} alt="" aria-hidden="true" draggable={false} className={className} />;
}
