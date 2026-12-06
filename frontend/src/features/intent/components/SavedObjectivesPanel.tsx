import * as React from "react";
import {
  createApiSuccessSchema,
  savedObjectiveSchema,
  savedObjectivesListDataSchema,
  type SavedObjectiveDto,
} from "@intentflow/shared";
import { Bookmark, Play, Plus, Trash2 } from "lucide-react";
import { z } from "zod";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import {
  API_BASE_URL,
  mutateJsonAndValidate,
  requestAndValidate,
} from "../../../services/api-client";

const listSchema = createApiSuccessSchema(savedObjectivesListDataSchema);
const singleSchema = createApiSuccessSchema(savedObjectiveSchema);
const deleteSchema = createApiSuccessSchema(z.object({ deleted: z.literal(true) }));

export function SavedObjectivesPanel({
  currentObjective,
  onRunObjective,
}: {
  currentObjective: string;
  onRunObjective: (objectiveText: string) => void;
}) {
  const [items, setItems] = React.useState<SavedObjectiveDto[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [name, setName] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await requestAndValidate(
          `${API_BASE_URL}/saved-objectives?limit=20`,
          listSchema,
        );
        if (active) {
          setItems(res.data.data.items);
          setError(null);
        }
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load saved objectives.");
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleSaveCurrent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || currentObjective.trim().length < 5) return;
    setSaving(true);
    setError(null);
    try {
      const res = await mutateJsonAndValidate(`${API_BASE_URL}/saved-objectives`, singleSchema, {
        method: "POST",
        body: {
          name: name.trim(),
          objectiveText: currentObjective.trim(),
        },
      });
      setItems((prev) => [res.data.data, ...prev]);
      setName("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save objective.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    try {
      await mutateJsonAndValidate(`${API_BASE_URL}/saved-objectives/${id}`, deleteSchema, {
        method: "DELETE",
      });
      setItems((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete objective.");
    }
  };

  return (
    <Card data-testid="saved-objectives-panel" className="border-border/80">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Bookmark className="h-4 w-4 text-amber-400" />
          Saved Reusable Objectives
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <form onSubmit={(e) => void handleSaveCurrent(e)} className="flex gap-2">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Name for current objective..."
            aria-label="Saved objective name"
            maxLength={120}
          />
          <Button
            type="submit"
            variant="outline"
            size="sm"
            disabled={saving || !name.trim() || currentObjective.trim().length < 5}
          >
            <Plus className="mr-1 h-3.5 w-3.5" />
            Save
          </Button>
        </form>

        {error ? <p className="text-xs text-rose-400">{error}</p> : null}

        {loading ? (
          <p className="text-xs text-muted">Loading saved objectives...</p>
        ) : items.length === 0 ? (
          <p className="text-xs text-muted">
            No saved objectives yet. Enter an objective above and save it for one-click reuse.
          </p>
        ) : (
          <div className="space-y-2">
            {items.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-background/40 p-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{item.name}</div>
                  <div className="truncate text-xs text-muted">{item.objectiveText}</div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onRunObjective(item.objectiveText)}
                    aria-label={`Run saved objective ${item.name}`}
                  >
                    <Play className="mr-1 h-3 w-3" />
                    Run
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => void handleDelete(item.id)}
                    aria-label={`Delete saved objective ${item.name}`}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-muted" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
