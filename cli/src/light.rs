//! The light: yours, the agent's, and what they make together. The numbers
//! are the design's own.

use std::sync::LazyLock;

use crate::screen::{Rgb, Screen, hex};

pub fn smooth(a: f32, b: f32, v: f32) -> f32 {
    let t = ((v - a) / (b - a)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

pub fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

pub struct Theme {
    pub dark: bool,
    pub base: Rgb,
    pub ink: Rgb,
    pub soft: Rgb,
    pub faint: Rgb,
    pub code: Rgb,
    pub me: Rgb,
    pub ag: Rgb,
    pub both: Rgb,
    pub hot: Rgb,
    pub bad: Rgb,
    pub good: Rgb,
    pub add: Rgb,
    pub del: Rgb,
    pub peak: f32,
}

pub static DARK: Theme = Theme {
    dark: true,
    base: hex(0x09090d),
    ink: hex(0xf4f1ee),
    soft: hex(0xa9a6ad),
    faint: hex(0x9b98a1),
    code: hex(0xcfd3e2),
    me: hex(0xff9a62),
    ag: hex(0x4f6bff),
    both: hex(0xff5f93),
    hot: hex(0xffd9b8),
    bad: hex(0xff3b52),
    good: hex(0x7ff0b4),
    add: hex(0x7fe3a8),
    del: hex(0xff8d8d),
    peak: 0.74,
};

pub static LIGHT: Theme = Theme {
    dark: false,
    base: hex(0xfffbf8),
    ink: hex(0x17131a),
    soft: hex(0x5b5560),
    faint: hex(0x6a6470),
    code: hex(0x4a4656),
    me: hex(0xffb288),
    ag: hex(0xa9bcff),
    both: hex(0xffa9c8),
    hot: hex(0xb8481a),
    bad: hex(0xff9aa2),
    good: hex(0x1f9d5b),
    add: hex(0x187a45),
    del: hex(0xc04444),
    peak: 0.95,
};

/// One of the two lights.
#[derive(Clone, Copy, Debug)]
pub struct Lamp {
    pub x: f32,
    pub y: f32,
    pub a: f32,
    pub r: f32,
}

/// A ring from where a key was pressed.
#[derive(Clone, Copy)]
pub struct Pulse {
    pub x: f32,
    pub y: f32,
    pub t: f32,
    pub a: f32,
}

/* Slow, silky noise. */
static RND: LazyLock<Vec<f32>> = LazyLock::new(|| {
    let mut s: i64 = 7;
    (0..4096)
        .map(|_| {
            s = (s * 16807) % 2147483647;
            (s as f64 / 2147483647.0) as f32
        })
        .collect()
});

fn at(x: i32, y: i32) -> f32 {
    RND[(x.wrapping_mul(57).wrapping_add(y.wrapping_mul(131)) & 4095) as usize]
}

/// A little unevenness, the same for a place every time: −0.5 to 0.5.
pub fn grain(x: i32, y: i32) -> f32 {
    at(x, y) - 0.5
}

fn noise(x: f32, y: f32) -> f32 {
    let (fx, fy) = (x.floor(), y.floor());
    let (mut u, mut v) = (x - fx, y - fy);
    u = u * u * (3.0 - 2.0 * u);
    v = v * v * (3.0 - 2.0 * v);
    let (i, j) = (fx as i32, fy as i32);
    let (a, b, c, d) = (at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1));
    a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

/// All that shines in one frame.
pub struct Scene<'a> {
    pub theme: &'a Theme,
    /// Seconds, for the slow folds.
    pub t: f32,
    pub me: Lamp,
    pub ag: Lamp,
    pub bloom: f32,
    /// 0: calm. 1: something failed.
    pub mood: f32,
    /// Seconds since tests passed, while their ring spreads.
    pub ring: Option<f32>,
    pub pulses: &'a [Pulse],
    pub now: f32,
}

/// Fills the screen with light.
pub fn shine(scr: &mut Screen, s: &Scene<'_>) {
    let (cols, rows, c, t) = (scr.cols, scr.rows, s.theme, s.t);
    let agent = crate::screen::mix(c.ag, c.bad, s.mood);
    let (ring, power) = match s.ring {
        Some(r) => (r * 62.0, (1.0 - r / 2.6).max(0.0).powf(1.5)),
        None => (0.0, 0.0),
    };
    for y in 0..rows * 2 {
        for x in 0..cols {
            let (px, py) = (x as f32 + 0.5, y as f32 / 2.0 + 0.25);
            // Folds, as in silk: the light is never a plain circle.
            let q = noise(px * 0.028 + t * 0.06, py * 0.062 - t * 0.045);
            let f = noise(px * 0.04 + q * 2.2 - t * 0.05, py * 0.08 + q * 1.9 + t * 0.03);
            let fold = 1.0 - (2.0 * f - 1.0).abs();
            let silk = 0.55 + 0.4 * q + 0.5 * fold * fold;
            let far = |l: &Lamp| (px - l.x).hypot((py - l.y) * 2.1);
            let d = far(&s.me) / s.me.r;
            let mut mine = s.me.a * (-d * d * 0.8).exp() * silk;
            let reach = far(&s.ag);
            let d = reach / s.ag.r;
            let its = s.ag.a * ((-d * d * 0.8).exp() * silk + 0.5 * (-d * d * 7.0).exp());
            for p in s.pulses {
                let age = s.now - p.t;
                let z = (px - p.x).hypot((py - p.y) * 2.1) - age * 34.0;
                mine += 0.17 * p.a * (-z * z * 0.05).exp() * (1.0 - age / 0.9).clamp(0.0, 1.0);
            }
            let mut rgb = c.base;
            let mut on = |to: Rgb, w: f32| {
                let w = (1.0 - (-w * 1.35).exp()) * c.peak;
                for i in 0..3 {
                    rgb[i] += (to[i] - rgb[i]) * w;
                }
            };
            let bl = s.bloom;
            if bl > 0.004 {
                let (u, v) = (px / cols as f32, py / rows as f32);
                on(c.ag, bl * 0.85 * smooth(0.95, 0.1, (u - 0.86).hypot((v - 0.86) * 0.8)) * silk);
                on(c.me, bl * smooth(0.8, 0.0, (u - 0.08).hypot((v - 0.2) * 0.9)) * silk);
                on(c.both, bl * 0.95 * smooth(0.62, 0.0, (u - 0.5 - 0.12 * (t * 0.4).sin()).hypot((v - 0.5) * 0.9)) * (silk + fold * 0.3));
            }
            on(agent, its);
            on(c.me, mine);
            let both = (its * mine * 3.2).min(1.0);
            if both > 0.01 {
                on(c.both, both);
            }
            let mut green = 0.0;
            if power > 0.01 {
                let z = reach - ring;
                green = power * (-z * z * 0.012).exp();
                on(c.good, green * 0.5);
            }
            let g = grain(x, y) * 2.4;
            let cell = ((y >> 1) * cols + x) as usize;
            scr.glow[cell * 2 + (y & 1) as usize] = rgb.map(|v| (v + g).clamp(0.0, 255.0));
            if y & 1 == 1 {
                scr.lum[cell] = (its * 1.25 + mine * 0.9 + bl * 0.5 + green * 0.5).clamp(0.0, 1.0);
            }
        }
    }
}
