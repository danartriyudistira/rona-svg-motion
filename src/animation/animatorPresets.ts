import type { AnimatableProperty, Easing } from '../model/types';

export interface BaseVals {
  tx: number;
  ty: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  opacity: number;
}

export interface BuiltTrack {
  property: AnimatableProperty;
  keyframes: { time: number; value: number; easing: Easing }[];
}

export interface AnimatorPreset {
  id: string;
  label: string;
  hint: string;
  build: (base: BaseVals, duration: number) => BuiltTrack[];
}

const EASE_OUT: [number, number, number, number] = [0, 0, 0.58, 1];
const EASE_IN: [number, number, number, number] = [0.42, 0, 1, 1];
const EASE_IN_OUT: [number, number, number, number] = [0.42, 0, 0.58, 1];

/** SVGator-style one-click animator presets relative to the element's current pose. */
export const ANIMATOR_PRESETS: AnimatorPreset[] = [
  {
    id: 'fade-in',
    label: 'Fade In',
    hint: 'Opacity 0 → 1',
    build: (b, d) => {
      const end = Math.min(0.6, d);
      return [
        {
          property: 'opacity',
          keyframes: [
            { time: 0, value: 0, easing: EASE_OUT },
            { time: end, value: b.opacity, easing: 'linear' },
          ],
        },
      ];
    },
  },
  {
    id: 'fade-out',
    label: 'Fade Out',
    hint: 'Opacity 1 → 0 di akhir',
    build: (b, d) => {
      const start = Math.max(0, d - Math.min(0.6, d));
      return [
        {
          property: 'opacity',
          keyframes: [
            { time: 0, value: b.opacity, easing: 'linear' },
            { time: start, value: b.opacity, easing: EASE_IN },
            { time: d, value: 0, easing: 'linear' },
          ],
        },
      ];
    },
  },
  {
    id: 'slide-in-left',
    label: 'Slide In Left',
    hint: 'Masuk dari kiri',
    build: (b, d) => {
      const end = Math.min(0.7, d);
      return [{ property: 'tx', keyframes: [{ time: 0, value: b.tx - 80, easing: EASE_OUT }, { time: end, value: b.tx, easing: 'linear' }] }];
    },
  },
  {
    id: 'slide-in-right',
    label: 'Slide In Right',
    hint: 'Masuk dari kanan',
    build: (b, d) => {
      const end = Math.min(0.7, d);
      return [{ property: 'tx', keyframes: [{ time: 0, value: b.tx + 80, easing: EASE_OUT }, { time: end, value: b.tx, easing: 'linear' }] }];
    },
  },
  {
    id: 'slide-in-up',
    label: 'Slide In Up',
    hint: 'Masuk dari bawah',
    build: (b, d) => {
      const end = Math.min(0.7, d);
      return [{ property: 'ty', keyframes: [{ time: 0, value: b.ty + 60, easing: EASE_OUT }, { time: end, value: b.ty, easing: 'linear' }] }];
    },
  },
  {
    id: 'slide-in-down',
    label: 'Slide In Down',
    hint: 'Masuk dari atas',
    build: (b, d) => {
      const end = Math.min(0.7, d);
      return [{ property: 'ty', keyframes: [{ time: 0, value: b.ty - 60, easing: EASE_OUT }, { time: end, value: b.ty, easing: 'linear' }] }];
    },
  },
  {
    id: 'pop-in',
    label: 'Pop In',
    hint: 'Scale + opacity muncul',
    build: (b, d) => {
      const end = Math.min(0.5, d);
      return [
        {
          property: 'scaleX',
          keyframes: [
            { time: 0, value: b.scaleX * 0.4, easing: EASE_OUT },
            { time: end, value: b.scaleX, easing: 'linear' },
          ],
        },
        {
          property: 'scaleY',
          keyframes: [
            { time: 0, value: b.scaleY * 0.4, easing: EASE_OUT },
            { time: end, value: b.scaleY, easing: 'linear' },
          ],
        },
        {
          property: 'opacity',
          keyframes: [
            { time: 0, value: 0, easing: EASE_OUT },
            { time: end, value: b.opacity, easing: 'linear' },
          ],
        },
      ];
    },
  },
  {
    id: 'spin',
    label: 'Spin',
    hint: 'Rotate 360° linear',
    build: (b, d) => [
      {
        property: 'rotation',
        keyframes: [
          { time: 0, value: b.rotation, easing: 'linear' },
          { time: d, value: b.rotation + 360, easing: 'linear' },
        ],
      },
    ],
  },
  {
    id: 'pulse',
    label: 'Pulse',
    hint: 'Scale 1 → 1.12 → 1',
    build: (b, d) => {
      const half = d / 2;
      return (['scaleX', 'scaleY'] as const).map((property) => ({
        property,
        keyframes: [
          { time: 0, value: b[property], easing: EASE_IN_OUT },
          { time: half, value: b[property] * 1.12, easing: EASE_IN_OUT },
          { time: d, value: b[property], easing: 'linear' },
        ],
      }));
    },
  },
  {
    id: 'float',
    label: 'Float',
    hint: 'Naik-turun halus',
    build: (b, d) => {
      const half = d / 2;
      return [
        {
          property: 'ty',
          keyframes: [
            { time: 0, value: b.ty, easing: EASE_IN_OUT },
            { time: half, value: b.ty - 14, easing: EASE_IN_OUT },
            { time: d, value: b.ty, easing: 'linear' },
          ],
        },
      ];
    },
  },
  {
    id: 'bounce',
    label: 'Bounce',
    hint: 'Pantulan vertikal',
    build: (b, d) => [
      {
        property: 'ty',
        keyframes: [
          { time: 0, value: b.ty, easing: EASE_OUT },
          { time: d * 0.3, value: b.ty - 30, easing: EASE_IN },
          { time: d * 0.55, value: b.ty, easing: EASE_OUT },
          { time: d * 0.75, value: b.ty - 12, easing: EASE_IN },
          { time: d, value: b.ty, easing: 'linear' },
        ],
      },
    ],
  },
  {
    id: 'shake',
    label: 'Shake',
    hint: 'Goyang rotasi',
    build: (b, d) => {
      const end = Math.min(0.7, d);
      return [
        {
          property: 'rotation',
          keyframes: [
            { time: 0, value: b.rotation, easing: EASE_IN_OUT },
            { time: end * 0.25, value: b.rotation - 7, easing: EASE_IN_OUT },
            { time: end * 0.5, value: b.rotation + 7, easing: EASE_IN_OUT },
            { time: end * 0.75, value: b.rotation - 4, easing: EASE_IN_OUT },
            { time: end, value: b.rotation, easing: 'linear' },
          ],
        },
      ];
    },
  },
];
