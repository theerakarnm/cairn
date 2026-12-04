import { Navigate, Outlet } from "react-router";
import { useMe } from "./use-me";

/** Signed-in users only: the board. Everyone else goes to Login. */
export function SignedInOnly() {
  const { data: me, isPending } = useMe();

  if (isPending) return null;
  if (!me) return <Navigate to="/login" replace />;
  return <Outlet />;
}

/** Login and Signup: a signed-in user goes on to the board. */
export function SignedOutOnly() {
  const { data: me, isPending } = useMe();

  if (isPending) return null;
  if (me) return <Navigate to="/" replace />;
  return <Outlet />;
}
