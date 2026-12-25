/**
 * Minimal subset of Satisium Ease's core/schema.ts needed by the vendored
 * math + preset modules. Original project: https://github.com/satisium/ease
 * (MIT, Copyright (c) 2026 Satishkumar (Satisium)) — see LICENSE-ease-MIT.txt.
 */

export interface Point2D {
  x: number;
  y: number;
}

export interface BezierParams {
  p1: Point2D;
  p2: Point2D;
}

export interface SpringParams {
  mass: number;
  stiffness: number;
  damping: number;
  velocity: number;
}

export type MotionEngine = 'bezier' | 'spring';

export interface EaseCurve {
  id: string;
  name: string;
  engine: MotionEngine;
  bezier: BezierParams;
  spring: SpringParams;
  suggestedDurationMs: number;
  isCustom?: boolean;
  parentId?: string;
  parentName?: string;
  category?: string;
  description?: string;
  useCases?: string[];
  variants?: EaseCurve[];
}
