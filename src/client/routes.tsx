import type { ComponentType } from "react";
import type { RouteObject } from "react-router";
import { SignedInOnly, SignedOutOnly } from "./auth/guards";

// Every screen is its own chunk, downloaded the first time it is visited.
function lazyPage(load: () => Promise<{ default: ComponentType }>) {
  return async () => ({ Component: (await load()).default });
}

/** Wraps a route in a guard: a layout route that renders it only for the right visitors. */
function guarded(Guard: ComponentType, route: RouteObject): RouteObject {
  return { Component: Guard, children: [route] };
}

// Shown while the first screen's chunk loads: just the page background.
function BlankPage() {
  return null;
}

const screens: RouteObject[] = [
  guarded(SignedInOnly, { path: "/", lazy: lazyPage(() => import("./pages/BoardPage")) }),
  guarded(SignedOutOnly, { path: "/login", lazy: lazyPage(() => import("./pages/LoginPage")) }),
  guarded(SignedOutOnly, { path: "/signup", lazy: lazyPage(() => import("./pages/SignupPage")) }),
  { path: "/forgot-password", lazy: lazyPage(() => import("./pages/ForgotPasswordPage")) },
  { path: "/reset-password", lazy: lazyPage(() => import("./pages/ResetPasswordPage")) },
  { path: "/verify-email", lazy: lazyPage(() => import("./pages/VerifyEmailPage")) },
  { path: "*", lazy: lazyPage(() => import("./pages/NotFoundPage")) },
];

export const routes: RouteObject[] = [{ HydrateFallback: BlankPage, children: screens }];
