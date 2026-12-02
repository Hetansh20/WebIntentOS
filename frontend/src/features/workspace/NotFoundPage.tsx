import { ArrowLeft, Compass } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "../../components/ui/button";
import { Card, CardContent } from "../../components/ui/card";

export function NotFoundPage() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center p-4">
      <Card className="w-full max-w-md text-center">
        <CardContent className="space-y-4 p-8">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-lg border border-border bg-sidebar text-primary-hover">
            <Compass className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-foreground">Page Not Found</h1>
            <p className="mt-1 text-xs text-muted">
              The requested workspace route does not exist or has moved.
            </p>
          </div>
          <Link to="/app/overview" className="inline-block">
            <Button variant="default" size="sm">
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Return to Overview
            </Button>
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}
