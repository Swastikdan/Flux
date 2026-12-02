//! CSS-style cubic-bezier sampling behind [`super::Easing`].

pub(super) fn cubic_bezier(x1: f32, y1: f32, x2: f32, y2: f32, t: f32) -> f32 {
    if t <= 0.0 {
        return 0.0;
    }
    if t >= 1.0 {
        return 1.0;
    }

    let u = solve_bezier_x(x1, x2, t);
    let (a, b, c) = bezier_coefficients(y1, y2);
    sample_bezier(a, b, c, u)
}

/// Coefficients for `f(u) = ((a * u + b) * u + c) * u`, the cubic bezier with
/// implicit endpoints 0 and 1.
fn bezier_coefficients(p1: f32, p2: f32) -> (f32, f32, f32) {
    let c = 3.0 * p1;
    let b = 3.0 * (p2 - p1) - c;
    let a = 1.0 - c - b;
    (a, b, c)
}

fn sample_bezier(a: f32, b: f32, c: f32, u: f32) -> f32 {
    ((a * u + b) * u + c) * u
}

fn sample_bezier_derivative(a: f32, b: f32, c: f32, u: f32) -> f32 {
    (3.0 * a * u + 2.0 * b) * u + c
}

/// Solve `x(u) = t` for `u`, where `x` is the cubic bezier's x component.
///
/// Newton-Raphson handles the common case quickly; if it fails to converge or
/// steps outside the curve, a bounded bisection fallback finishes the job.
fn solve_bezier_x(x1: f32, x2: f32, t: f32) -> f32 {
    const NEWTON_ITERATIONS: usize = 8;
    const BISECTION_ITERATIONS: usize = 32;
    const EPSILON: f32 = 1e-6;

    if t <= 0.0 {
        return 0.0;
    }
    if t >= 1.0 {
        return 1.0;
    }

    let (a, b, c) = bezier_coefficients(x1, x2);
    let mut u = t;

    for _ in 0..NEWTON_ITERATIONS {
        let error = sample_bezier(a, b, c, u) - t;
        if error.abs() <= EPSILON {
            return u;
        }

        let derivative = sample_bezier_derivative(a, b, c, u);
        if derivative.abs() <= EPSILON {
            break;
        }

        let next = u - error / derivative;
        if !(0.0..=1.0).contains(&next) {
            break;
        }
        u = next;
    }

    let mut low = 0.0;
    let mut high = 1.0;
    let mut u = t;

    for _ in 0..BISECTION_ITERATIONS {
        let error = sample_bezier(a, b, c, u) - t;
        if error.abs() <= EPSILON {
            return u;
        }

        if error < 0.0 {
            low = u;
        } else {
            high = u;
        }
        u = (low + high) * 0.5;
    }

    u
}
