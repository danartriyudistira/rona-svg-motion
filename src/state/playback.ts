import { create } from 'zustand';

export interface PlaybackState {
  time: number;
  playing: boolean;
  setTime: (time: number) => void;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  stop: () => void;
}

export const usePlayback = create<PlaybackState>((set, get) => ({
  time: 0,
  playing: false,
  setTime: (time) => set({ time: Math.max(0, time) }),
  play: () => set({ playing: true }),
  pause: () => set({ playing: false }),
  toggle: () => set((s) => ({ playing: !s.playing })),
  stop: () => {
    void get;
    set({ playing: false, time: 0 });
  },
}));
