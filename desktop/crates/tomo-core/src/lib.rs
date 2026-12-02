//! Click-through hit testing for the transparent Tomo window.
//!
//! The window covers the bottom of the screen, but only a few rectangles (Tomo, a balloon,
//! the menu, the chat bubble) should catch the mouse. Everything else clicks through to
//! whatever is underneath. The frontend reports the rectangles in logical pixels relative to
//! the window; the native side polls the cursor and asks `cursor_over` whether to catch it.

use serde::Deserialize;

#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl Rect {
    pub fn contains(&self, px: f64, py: f64) -> bool {
        self.w > 0.0 && self.h > 0.0 && px >= self.x && px < self.x + self.w && py >= self.y && py < self.y + self.h
    }
}

/// Convert a cursor position in physical screen pixels to logical pixels inside the window.
pub fn to_window_local(cursor: (f64, f64), window_origin: (f64, f64), scale: f64) -> (f64, f64) {
    let s = if scale > 0.0 { scale } else { 1.0 };
    ((cursor.0 - window_origin.0) / s, (cursor.1 - window_origin.1) / s)
}

/// True when the cursor is inside the window and over any reported rectangle.
pub fn cursor_over(rects: &[Rect], cursor: (f64, f64), window_origin: (f64, f64), window_size: (f64, f64), scale: f64) -> bool {
    let (lx, ly) = to_window_local(cursor, window_origin, scale);
    let (w, h) = (window_size.0 / if scale > 0.0 { scale } else { 1.0 }, window_size.1 / if scale > 0.0 { scale } else { 1.0 });
    if lx < 0.0 || ly < 0.0 || lx >= w || ly >= h {
        return false;
    }
    rects.iter().any(|r| r.contains(lx, ly))
}

#[cfg(test)]
mod tests {
    use super::*;

    const R: Rect = Rect { x: 100.0, y: 200.0, w: 50.0, h: 80.0 };

    #[test]
    fn rect_edges() {
        assert!(R.contains(100.0, 200.0));
        assert!(R.contains(149.9, 279.9));
        assert!(!R.contains(150.0, 200.0));
        assert!(!R.contains(99.9, 250.0));
        assert!(!Rect { x: 0.0, y: 0.0, w: 0.0, h: 10.0 }.contains(0.0, 0.0));
    }

    #[test]
    fn converts_with_scale() {
        assert_eq!(to_window_local((1250.0, 900.0), (1000.0, 600.0), 2.0), (125.0, 150.0));
        assert_eq!(to_window_local((10.0, 10.0), (0.0, 0.0), 0.0), (10.0, 10.0));
    }

    #[test]
    fn catches_only_over_a_rect() {
        let rects = [R];
        // window at (0, 600) physical, 1920x440 physical, scale 1
        assert!(cursor_over(&rects, (120.0, 600.0 + 220.0), (0.0, 600.0), (1920.0, 440.0), 1.0));
        assert!(!cursor_over(&rects, (500.0, 600.0 + 220.0), (0.0, 600.0), (1920.0, 440.0), 1.0));
        // outside the window entirely
        assert!(!cursor_over(&rects, (120.0, 100.0), (0.0, 600.0), (1920.0, 440.0), 1.0));
        // high dpi: logical (120, 220) is physical (240, 440) from the window origin
        assert!(cursor_over(&rects, (240.0, 600.0 + 440.0), (0.0, 600.0), (3840.0, 880.0), 2.0));
    }

    #[test]
    fn no_rects_means_click_through() {
        assert!(!cursor_over(&[], (10.0, 10.0), (0.0, 0.0), (100.0, 100.0), 1.0));
    }
}
