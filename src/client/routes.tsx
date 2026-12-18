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
  guarded(SignedInOnly, { path: "/", lazy: lazyPage(() => import("./pages/OverviewPage")) }),
  guarded(SignedInOnly, { path: "/lanes", lazy: lazyPage(() => import("./pages/LanesPage")) }),
  guarded(SignedInOnly, { path: "/settings", lazy: lazyPage(() => import("./pages/SettingsPage")) }),
  guarded(SignedInOnly, { path: "/p/:project", lazy: lazyPage(() => import("./pages/ProjectPage")) }),
  guarded(SignedInOnly, { path: "/p/:project/l/:lane", lazy: lazyPage(() => import("./pages/LanePage")) }),
  guarded(SignedInOnly, { path: "/p/:project/l/:lane/t/:task", lazy: lazyPage(() => import("./pages/TaskPage")) }),
  guarded(SignedOutOnly, { path: "/login", lazy: lazyPage(() => import("./pages/LoginPage")) }),
  { path: "/forgot-password", lazy: lazyPage(() => import("./pages/ForgotPasswordPage")) },
  { path: "/reset-password", lazy: lazyPage(() => import("./pages/ResetPasswordPage")) },
  { path: "*", lazy: lazyPage(() => import("./pages/NotFoundPage")) },
];

export const routes: RouteObject[] = [{ HydrateFallback: BlankPage, children: screens }];
