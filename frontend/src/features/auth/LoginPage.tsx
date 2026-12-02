import { zodResolver } from "@hookform/resolvers/zod";
import { AlertTriangle, Eye, EyeOff, Lock, LogIn, ShieldCheck } from "lucide-react";
import * as React from "react";
import { useForm } from "react-hook-form";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { Alert, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../../components/ui/card";
import { ApiClientError } from "../../services/api-client";
import { loginRequestSchema, type LoginRequest } from "./auth.schemas";
import { sanitizeRedirectTarget } from "./redirect.utils";
import { useAuth } from "./useAuth";

const DEMO_EMAIL_PRESETS: ReadonlyArray<{ label: string; email: string; role: string }> = [
  { label: "Admin", email: "admin@intentflow.demo", role: "ADMIN" },
  { label: "Manager", email: "manager@intentflow.demo", role: "MANAGER" },
  { label: "Viewer", email: "viewer@intentflow.demo", role: "VIEWER" },
];

function formatLoginError(error: unknown): { title: string; message: string } {
  if (error instanceof ApiClientError) {
    if (error.code === "RATE_LIMIT_EXCEEDED") {
      const waitHint = error.retryAfterSeconds
        ? ` Retry in approximately ${error.retryAfterSeconds}s.`
        : "";
      return {
        title: "Too Many Sign-In Attempts",
        message: `${error.message}${waitHint}`,
      };
    }
    if (error.code === "CSRF_INVALID" || error.code === "ORIGIN_FORBIDDEN") {
      return {
        title: "Security Check Failed",
        message: `${error.message} Refresh and try again.`,
      };
    }
    if (error.code === "INVALID_CREDENTIALS") {
      return {
        title: "Authentication Failed",
        message: "Invalid email or password.",
      };
    }
    if (error.statusCode === 0) {
      return {
        title: "Backend Unavailable",
        message: error.message,
      };
    }
    return {
      title: "Unable to Sign In",
      message: error.correlationId
        ? `${error.message} (Correlation ID: ${error.correlationId})`
        : error.message,
    };
  }
  return {
    title: "Unable to Sign In",
    message: "An unexpected authentication error occurred.",
  };
}

export function LoginPage() {
  const { isAuthenticated, isLoading, login } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirectTarget = sanitizeRedirectTarget(searchParams.get("next"));

  const [showPassword, setShowPassword] = React.useState(false);
  const [submitError, setSubmitError] = React.useState<{ title: string; message: string } | null>(
    null,
  );

  const {
    register,
    handleSubmit,
    setValue,
    setFocus,
    formState: { errors, isSubmitting },
  } = useForm<LoginRequest>({
    resolver: zodResolver(loginRequestSchema),
    defaultValues: {
      email: "",
      password: "",
    },
  });

  if (!isLoading && isAuthenticated) {
    return <Navigate to={redirectTarget} replace />;
  }

  const onSubmit = async (values: LoginRequest) => {
    setSubmitError(null);
    try {
      await login(values);
      navigate(redirectTarget, { replace: true });
    } catch (err) {
      setSubmitError(formatLoginError(err));
    }
  };

  const handleSelectDemoEmail = (email: string) => {
    setSubmitError(null);
    setValue("email", email, { shouldValidate: true, shouldDirty: true });
    setValue("password", "", { shouldValidate: false });
    setFocus("password");
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4 py-10 text-foreground">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center space-y-2 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-primary/40 bg-primary/15 text-primary-hover">
            <ShieldCheck className="h-6 w-6" aria-hidden="true" />
          </div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-foreground">IntentFlow</h1>
            <Badge variant="accent">Phase 03 Auth</Badge>
          </div>
          <p className="text-sm text-muted">From human intent to verified action.</p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Sign in to Workspace</CardTitle>
            <CardDescription>
              Protected by HttpOnly JWT sessions, signed CSRF tokens, and RBAC enforcement.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {submitError ? (
              <Alert variant="error" role="alert">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div>
                  <AlertTitle>{submitError.title}</AlertTitle>
                  <AlertDescription>{submitError.message}</AlertDescription>
                </div>
              </Alert>
            ) : null}

            <form
              onSubmit={(event) => {
                void handleSubmit(onSubmit)(event);
              }}
              noValidate
              className="space-y-4"
            >
              <div className="space-y-1.5">
                <label htmlFor="login-email" className="block text-sm font-medium text-foreground">
                  Email address
                </label>
                <input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  placeholder="name@intentflow.demo"
                  aria-invalid={errors.email ? "true" : "false"}
                  aria-describedby={errors.email ? "login-email-error" : undefined}
                  className="w-full rounded-md border border-border bg-sidebar px-3 py-2 text-sm text-foreground placeholder:text-muted/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-hover"
                  {...register("email")}
                />
                {errors.email ? (
                  <p id="login-email-error" role="alert" className="text-xs text-error">
                    {errors.email.message}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="login-password"
                  className="block text-sm font-medium text-foreground"
                >
                  Password
                </label>
                <div className="relative">
                  <input
                    id="login-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    placeholder="Enter your password"
                    aria-invalid={errors.password ? "true" : "false"}
                    aria-describedby={errors.password ? "login-password-error" : undefined}
                    className="w-full rounded-md border border-border bg-sidebar px-3 py-2 pr-10 text-sm text-foreground placeholder:text-muted/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-hover"
                    {...register("password")}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    aria-pressed={showPassword}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-muted hover:text-foreground cursor-pointer"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
                {errors.password ? (
                  <p id="login-password-error" role="alert" className="text-xs text-error">
                    {errors.password.message}
                  </p>
                ) : null}
              </div>

              <Button type="submit" disabled={isSubmitting} className="w-full">
                <LogIn className="h-4 w-4" aria-hidden="true" />
                {isSubmitting ? "Signing in..." : "Sign in"}
              </Button>
            </form>

            <div className="space-y-2 border-t border-border pt-4">
              <div className="flex items-center gap-1.5 text-xs font-medium text-muted">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                Local demo email quick-fill (passwords stay in local gitignored file)
              </div>
              <div className="flex flex-wrap gap-2">
                {DEMO_EMAIL_PRESETS.map((preset) => (
                  <Button
                    key={preset.email}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleSelectDemoEmail(preset.email)}
                  >
                    {preset.label} ({preset.role})
                  </Button>
                ))}
              </div>
              <p className="text-[11px] leading-relaxed text-muted">
                Retrieve local demo passwords from{" "}
                <code className="rounded bg-sidebar px-1 py-0.5 font-mono text-foreground">
                  backend/.demo-credentials.local.json
                </code>{" "}
                generated by{" "}
                <code className="font-mono text-foreground">npm run auth:provision-demo</code>.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
