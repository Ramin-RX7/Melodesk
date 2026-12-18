import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  isGroup,
  newSmartDefinition,
  newSmartRule,
  noRuleValue,
  normalizeSmartText,
  operatorsFor,
  smartFields,
  smartFieldOptions,
  smartOperators,
  smartSorts,
  validSmartDefinition,
  validSmartRule,
  usesRuleList,
  type SmartChoices,
  type SmartDefinition,
  type SmartField,
  type SmartGroup,
  type SmartOperator,
  type SmartPreview,
  type SmartRule,
} from "../../utils/smartPlaylistRules";
import type { FileItem, Playlist } from "../types";
import { IoAdd, IoClose, IoSparkles } from "react-icons/io5";
import { ArtworkDialog, artworkButton } from "./ArtworkDialog";
import styles from "./SmartPlaylistEditor.module.css";

type Preset = { label: string; rules: SmartRule[]; sort?: SmartDefinition["sort"][number] };
const presets: Preset[] = [
  {
    label: "Played in the last 3 days",
    rules: [{ field: "lastPlayed", operator: "within", value: 3 }],
    sort: { field: "lastPlayed", descending: true },
  },
  { label: "Never played", rules: [{ field: "playCount", operator: "is", value: 0 }] },
  {
    label: "Least-played favorites",
    rules: [{ field: "favorite", operator: "yes" }],
    sort: { field: "playCount", descending: false },
  },
  {
    label: "Newly added",
    rules: [{ field: "added", operator: "within", value: 30 }],
    sort: { field: "added", descending: true },
  },
  {
    label: "Favorites I haven’t heard lately",
    rules: [
      { field: "favorite", operator: "yes" },
      { field: "lastPlayed", operator: "within", value: 30 },
    ],
  },
];

function describeRule(rule: SmartRule, choices: NonNullable<SmartChoices[SmartField]>) {
  const { field, operator, value, values, upper, days } = rule;
  const [label, kind] = smartFields[field];
  if (!validSmartRule(rule))
    return `Choose ${usesRuleList(operator) ? "values" : "a value"} to finish this ${label.toLowerCase()} rule.`;
  const name = (entry: string | number | undefined) =>
    choices.find((choice) => choice.value === entry)?.label ?? String(entry);
  const quoted = (entry: string | number | undefined) => `“${name(entry)}”`;
  const period = (count: number | string | undefined) => `${count} ${count === 1 ? "day" : "days"}`;
  if (field === "playlist")
    return `Songs ${operator === "is" ? "in" : "outside"} the ${quoted(value)} playlist.`;
  if (field === "favorite")
    return operator === "yes"
      ? "Songs you’ve added to Favorites."
      : "Songs outside your Favorites.";
  if (kind === "boolean")
    return `Songs ${operator === "yes" ? "with" : "without"} ${label.toLowerCase()}.`;
  if (operator === "missing")
    return field === "lastPlayed" || field === "firstPlayed"
      ? "Songs you’ve never played."
      : `Songs with no ${label.toLowerCase()} recorded.`;
  if (kind === "date") {
    const action =
      field === "added"
        ? "added to your library"
        : field === "firstPlayed"
          ? "first played"
          : "last played";
    return `Songs ${action} ${operator === "within" ? `in the past ${period(value)}` : `${operator} ${value}`}.`;
  }
  if (kind === "number" || kind === "window") {
    if (field === "year") {
      if (operator === "more") return `Songs released after ${value}.`;
      if (operator === "atLeast") return `Songs released in ${value} or later.`;
      if (operator === "less") return `Songs released before ${value}.`;
      if (operator === "is") return `Songs released in ${value}.`;
      if (operator === "isNot") return `Songs released in a year other than ${value}.`;
      return `Songs released from ${value} through ${upper}.`;
    }
    const comparison = {
      is: "equal to",
      isNot: "different from",
      more: "above",
      less: "below",
      atLeast: "at least",
    };
    const range =
      operator === "between"
        ? `between ${value} and ${upper}`
        : `${comparison[operator as keyof typeof comparison]} ${value}`;
    const subject =
      field === "playCount"
        ? "a lifetime play count"
        : field === "playsWithin"
          ? `a play count in the past ${period(days)}`
          : `a ${label.toLowerCase()}`;
    return `Songs with ${subject} ${range}.`;
  }
  const subject = field === "folder" ? "library folder" : label.toLowerCase();
  if (usesRuleList(operator)) {
    return `Songs whose ${subject} matches ${operator === "oneOf" ? "any" : "none"} of these values: ${values!.map(quoted).join(", ")}.`;
  }
  return `Songs whose ${subject} ${smartOperators[operator].toLowerCase()} ${quoted(value)}.`;
}

function RuleValues({
  rule,
  choices,
  invalid,
  listId,
  onChange,
}: {
  rule: SmartRule;
  choices: NonNullable<SmartChoices[SmartField]>;
  invalid: boolean;
  listId: string;
  onChange: (rule: SmartRule) => void;
}) {
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const values = rule.values ?? [];
  const pending = draft.trim();
  const add = () => {
    if (!pending || values.length >= 100) return;
    const duplicate = values.some(
      (value) => normalizeSmartText(value) === normalizeSmartText(pending),
    );
    if (!duplicate) onChange({ ...rule, values: [...values, pending] });
    setDraft("");
    inputRef.current?.focus();
  };
  return (
    <div className={styles.values}>
      <label htmlFor={listId}>Values</label>
      <div className={styles.valueEntry}>
        <input
          ref={inputRef}
          id={listId}
          list={`${listId}-choices`}
          value={draft}
          maxLength={4096}
          aria-invalid={invalid && !values.length}
          placeholder={`Add ${smartFields[rule.field][0].toLowerCase()}`}
          data-unadded={pending ? true : undefined}
          data-rule-input
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && pending) {
              event.preventDefault();
              add();
            }
          }}
        />
        <datalist id={`${listId}-choices`}>
          {choices.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </datalist>
        <button
          type="button"
          className={styles.addValue}
          disabled={!pending || values.length >= 100}
          onClick={add}
        >
          <IoAdd aria-hidden /> <span>Add</span>
        </button>
      </div>
    </div>
  );
}

function RuleEditor({
  rule,
  choices,
  onChange,
  onRemove,
  submitted,
}: {
  rule: SmartRule;
  choices: SmartChoices;
  onChange: (rule: SmartRule) => void;
  onRemove: () => void;
  submitted: boolean;
}) {
  const listId = useId();
  const kind = smartFields[rule.field][1];
  const choicesForField = choices[rule.field] ?? [];
  const numeric = kind === "number" || kind === "window" || rule.operator === "within";
  const invalid = submitted && !validSmartRule(rule);
  const multi = usesRuleList(rule.operator);
  const extraInput = kind === "window" || rule.operator === "between";
  const optionLabel = (operator: SmartOperator) => {
    if (rule.field === "playlist") return operator === "is" ? "Is in" : "Is outside";
    if (rule.field === "lastPlayed" && operator === "missing") return "Never played";
    if (operator === "yes" || operator === "no") return operator === "yes" ? "Yes" : "No";
    return smartOperators[operator];
  };
  const choose = (field: SmartField, operator: SmartOperator) =>
    onChange({
      field,
      operator,
      value:
        operator === "within"
          ? 30
          : field === rule.field && !usesRuleList(operator) && kind !== "date"
            ? rule.value
            : undefined,
      values:
        field === rule.field && usesRuleList(operator)
          ? (rule.values ??
            (typeof rule.value === "string" && rule.value.trim() ? [rule.value] : []))
          : undefined,
      days: field === "playsWithin" ? (rule.days ?? 30) : undefined,
    });
  return (
    <div className={styles.rule} data-invalid-rule={invalid || undefined}>
      <div
        className={styles.ruleControls}
        data-extra-input={extraInput || undefined}
        data-five-inputs={kind === "window" && rule.operator === "between" ? true : undefined}
        data-has-value={!noRuleValue(rule.operator)}
      >
        <label>
          Song detail
          <select
            value={rule.field}
            onChange={(event) => {
              const field = event.target.value as SmartField;
              choose(field, operatorsFor(field)[0]);
            }}
          >
            {smartFieldOptions(rule.field).map((field) => (
              <option key={field} value={field}>
                {smartFields[field][0]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Condition
          <select
            value={rule.operator}
            onChange={(event) => choose(rule.field, event.target.value as SmartOperator)}
          >
            {operatorsFor(rule.field).map((operator) => (
              <option key={operator} value={operator}>
                {optionLabel(operator)}
              </option>
            ))}
          </select>
        </label>
        {kind === "window" && (
          <label>
            Window in days
            <input
              type="number"
              min={1}
              value={rule.days ?? ""}
              data-rule-input
              aria-invalid={invalid && !(rule.days && rule.days > 0)}
              onChange={(event) =>
                onChange({ ...rule, days: event.target.valueAsNumber || undefined })
              }
            />
          </label>
        )}
        {multi && (
          <RuleValues
            key={rule.field}
            rule={rule}
            choices={choicesForField}
            invalid={invalid}
            listId={listId}
            onChange={onChange}
          />
        )}
        {!multi && !noRuleValue(rule.operator) && (
          <label>
            {rule.operator === "within"
              ? "Days"
              : rule.operator === "between"
                ? "Minimum"
                : "Value"}
            {kind === "choice" ? (
              <select
                data-rule-input
                data-missing-choice={
                  rule.field === "playlist" &&
                  !!rule.value &&
                  !choicesForField.some(({ value }) => value === rule.value)
                }
                aria-invalid={invalid}
                value={rule.value ?? ""}
                onChange={(event) => onChange({ ...rule, value: event.target.value })}
              >
                <option value="">Choose…</option>
                {rule.value && !choicesForField.some(({ value }) => value === rule.value) && (
                  <option value={rule.value}>
                    {rule.field === "playlist" ? "Unavailable playlist" : String(rule.value)}
                  </option>
                )}
                {choicesForField.map(({ value, label }) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                data-rule-input
                aria-invalid={invalid && (rule.operator !== "between" || rule.value === undefined)}
                type={numeric ? "number" : kind === "date" ? "date" : "text"}
                min={numeric ? (rule.operator === "within" ? 1 : 0) : undefined}
                step={numeric && kind === "number" ? "any" : undefined}
                list={kind === "pick" ? listId : undefined}
                value={rule.value ?? ""}
                onChange={(event) =>
                  onChange({
                    ...rule,
                    value: numeric
                      ? event.target.value === ""
                        ? undefined
                        : event.target.valueAsNumber
                      : event.target.value,
                  })
                }
              />
            )}
            {kind === "pick" && (
              <datalist id={listId}>
                {choicesForField.map(({ value }) => (
                  <option key={value} value={value} />
                ))}
              </datalist>
            )}
          </label>
        )}
        {rule.operator === "between" && (
          <label>
            Maximum
            <input
              data-rule-input
              aria-invalid={invalid}
              type="number"
              min={0}
              step="any"
              value={rule.upper ?? ""}
              onChange={(event) =>
                onChange({
                  ...rule,
                  upper: event.target.value === "" ? undefined : event.target.valueAsNumber,
                })
              }
            />
          </label>
        )}
      </div>
      <button
        type="button"
        className={styles.remove}
        onClick={onRemove}
        aria-label="Remove rule"
        title="Remove rule"
      >
        <IoClose aria-hidden />
      </button>
      {multi && !!rule.values?.length && (
        <ul className={styles.chips}>
          {rule.values.map((value, index) => (
            <li key={index}>
              <span>
                {choicesForField.find((choice) => choice.value === value)?.label ?? value}
              </span>
              <button
                type="button"
                aria-label={`Remove ${value}`}
                onClick={() =>
                  onChange({
                    ...rule,
                    values: rule.values?.filter((_, position) => position !== index),
                  })
                }
              >
                <IoClose aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!invalid && (
        <small className={styles.ruleDescription}>{describeRule(rule, choicesForField)}</small>
      )}
      {invalid && (
        <small className={styles.error}>
          {multi
            ? "Add at least one value."
            : rule.operator === "between"
              ? "Enter a valid minimum and maximum."
              : kind === "window"
                ? "Enter a positive number of days and a play count."
                : "Enter a valid value for this rule."}
        </small>
      )}
    </div>
  );
}

function GroupEditor({
  group,
  choices,
  onChange,
  onRemove,
  depth = 0,
  submitted,
}: {
  group: SmartGroup;
  choices: SmartChoices;
  onChange: (group: SmartGroup) => void;
  onRemove?: () => void;
  depth?: number;
  submitted: boolean;
}) {
  const replace = (index: number, entry?: SmartGroup | SmartRule) => {
    const rules = [...group.rules];
    if (entry) rules[index] = entry;
    else rules.splice(index, 1);
    onChange({ ...group, rules });
  };
  return (
    <div
      className={styles.group}
      data-invalid-rule={submitted && !group.rules.length ? true : undefined}
    >
      <div className={styles.groupHeader}>
        <div className={styles.match} role="group" aria-label="Which rules should a song match?">
          {(["all", "any", "none"] as const).map((mode) => (
            <button
              type="button"
              key={mode}
              aria-pressed={group.mode === mode}
              onClick={() => onChange({ ...group, mode })}
            >
              {mode === "all" ? "Match all" : mode === "any" ? "Match any" : "Match none"}
            </button>
          ))}
        </div>
        {onRemove && (
          <button type="button" className={artworkButton} onClick={onRemove}>
            Remove group
          </button>
        )}
      </div>
      {group.rules.map((entry, index) =>
        isGroup(entry) ? (
          <GroupEditor
            key={index}
            group={entry}
            choices={choices}
            depth={depth + 1}
            submitted={submitted}
            onChange={(next) => replace(index, next)}
            onRemove={() => replace(index)}
          />
        ) : (
          <RuleEditor
            key={index}
            rule={entry}
            choices={choices}
            submitted={submitted}
            onChange={(next) => replace(index, next)}
            onRemove={() => replace(index)}
          />
        ),
      )}
      {!group.rules.length && (
        <small className={submitted ? styles.error : undefined}>Add a rule to this group.</small>
      )}
      <div className={styles.row}>
        <button
          data-rule-input
          type="button"
          className={styles.addValue}
          onClick={() => onChange({ ...group, rules: [...group.rules, newSmartRule()] })}
        >
          <IoAdd aria-hidden /> Add rule
        </button>
        <button
          type="button"
          className={artworkButton}
          disabled={depth >= 11}
          onClick={() =>
            onChange({
              ...group,
              rules: [...group.rules, { mode: "all", rules: [newSmartRule()] }],
            })
          }
        >
          Add rule group
        </button>
      </div>
    </div>
  );
}

export default function SmartPlaylistEditor({
  playlist,
  tracks,
  initialName,
  onRegular,
  onClose,
  onSaved,
}: {
  playlist?: Playlist;
  tracks: FileItem[];
  initialName?: string;
  onRegular?: (name: string) => void;
  onClose: () => void;
  onSaved: (playlist: Playlist) => void;
}) {
  const [name, setName] = useState(playlist?.name ?? initialName ?? "");
  const [definition, setDefinition] = useState(
    () => playlist?.smart?.definition ?? newSmartDefinition(),
  );
  const [choices, setChoices] = useState<SmartChoices>({});
  const [revision, setRevision] = useState(0);
  const [preview, setPreview] = useState<{
    definition: SmartDefinition;
    revision: number;
    result: SmartPreview | null;
  }>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const advancedRef = useRef<HTMLDetailsElement>(null);
  const nameError = useId();
  const missingName = submitted && !name.trim();
  const invalidLimit =
    submitted &&
    definition.limit !== undefined &&
    (!Number.isSafeInteger(definition.limit) || definition.limit < 1);
  const savingRef = useRef(false);
  const valid = validSmartDefinition(definition);
  const current =
    preview?.definition === definition && preview.revision === revision ? preview : undefined;
  const songNames = useMemo(
    () => new Map(tracks.map((track) => [track.path, track.metadata?.title || track.name])),
    [tracks],
  );
  useEffect(() => {
    let active = true;
    let latest = 0;
    const load = () => {
      const request = ++latest;
      void window.api
        .getSmartPlaylistChoices()
        .then((value) => {
          if (active && request === latest) setChoices(value);
        })
        .catch(console.error);
      setRevision((value) => value + 1);
    };
    load();
    const unsubscribe = window.api.onPlaylistsChanged(load);
    const invalidate = () => setRevision((value) => value + 1);
    const unsubscribeHistory = window.api.onSmartPlaylistHistoryChanged(invalidate);
    const unsubscribeFavorites = window.api.onFavoritesChanged(invalidate);
    return () => {
      active = false;
      unsubscribe();
      unsubscribeHistory();
      unsubscribeFavorites();
    };
  }, [tracks]);
  useEffect(() => {
    if (!valid) return;
    let active = true;
    const timer = setTimeout(() => {
      void window.api
        .previewSmartPlaylist(definition)
        .then((result) => {
          if (active) setPreview({ definition, revision, result });
        })
        .catch(() => {
          if (active) setPreview({ definition, revision, result: null });
        });
    }, 140);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [definition, revision, valid]);
  const nextUpdate = current?.result?.nextUpdate;
  useEffect(() => {
    if (nextUpdate === undefined) return;
    const timer = setTimeout(
      () => setRevision((value) => value + 1),
      Math.min(2_147_483_647, Math.max(1, nextUpdate - Date.now())),
    );
    return () => clearTimeout(timer);
  }, [nextUpdate]);

  const applyPreset = (preset: Preset) => {
    const next = newSmartDefinition();
    next.group.rules = preset.rules.map((rule) => ({ ...rule }));
    if (preset.label === "Favorites I haven’t heard lately") {
      next.group.rules = [next.group.rules[0], { mode: "none", rules: [next.group.rules[1]] }];
    }
    if (preset.sort) next.sort = [preset.sort];
    setDefinition(next);
  };
  const save = async () => {
    if (savingRef.current) return;
    setSubmitted(true);
    setError("");
    if (!name.trim()) {
      nameRef.current?.focus();
      return;
    }
    const pending = formRef.current?.querySelector<HTMLInputElement>("[data-unadded]");
    if (pending) {
      setError("Click Add or press Enter to include the value you typed.");
      pending.focus();
      return;
    }
    if (!valid) {
      setError("Complete the highlighted fields before saving.");
      requestAnimationFrame(() => {
        const form = formRef.current;
        const input = form?.querySelector<HTMLElement>('[data-invalid-rule] [aria-invalid="true"]');
        const emptyGroup = form?.querySelector<HTMLElement>(
          "[data-invalid-rule] button[data-rule-input]",
        );
        if (input || emptyGroup) (input ?? emptyGroup)?.focus();
        else {
          const limit = form?.querySelector<HTMLInputElement>('input[aria-label="Track limit"]');
          if (limit?.getAttribute("aria-invalid") === "true" && advancedRef.current) {
            advancedRef.current.open = true;
            limit.focus();
          } else form?.querySelector<HTMLElement>("[data-rule-input]")?.focus();
        }
      });
      return;
    }
    if (current?.result?.missingSources.length) {
      setError("Choose an available playlist in the rule before saving.");
      formRef.current?.querySelector<HTMLElement>('[data-missing-choice="true"]')?.focus();
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError("");
    try {
      const updated = await window.api.saveSmartPlaylist(name.trim(), definition, playlist?.id);
      if (updated) onSaved(updated);
      else setError("Couldn’t save the smart playlist. Check the rules and try again.");
    } catch {
      setError("Couldn’t save the smart playlist. Try again.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
  return (
    <ArtworkDialog
      title={playlist ? "Edit Smart Playlist" : "Create New Playlist"}
      busy={saving}
      width={1000}
      onClose={onClose}
    >
      <form
        className={styles.editor}
        ref={formRef}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className={styles.identity}>
          <label>
            Playlist name
            <input
              ref={nameRef}
              data-initial-focus
              aria-label="Playlist name"
              required
              aria-invalid={missingName}
              aria-describedby={missingName ? nameError : undefined}
              value={name}
              disabled={saving}
              onChange={(event) => setName(event.target.value)}
            />
            {missingName && (
              <small id={nameError} className={styles.error} role="alert">
                Enter a playlist name.
              </small>
            )}
          </label>
          {onRegular && (
            <label className={styles.smartToggle}>
              <input type="checkbox" checked disabled={saving} onChange={() => onRegular(name)} />
              <IoSparkles aria-hidden /> Smart playlist
            </label>
          )}
        </div>
        <details className={styles.options}>
          <summary>Start from a preset</summary>
          <div className={styles.presetList}>
            {presets.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className={styles.addValue}
                disabled={saving}
                onClick={() => applyPreset(preset)}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </details>
        <div className={styles.workspace}>
          <section className={styles.conditions} aria-label="Playlist rules">
            <h4>Which songs should this playlist include?</h4>
            <p>Pick a song detail and a condition for each rule.</p>
            <GroupEditor
              group={definition.group}
              choices={choices}
              submitted={submitted}
              onChange={(group) => setDefinition({ ...definition, group })}
            />
            <details className={styles.options} ref={advancedRef}>
              <summary>Sort order and track limit</summary>
              <div className={styles.sortOptions}>
                {definition.sort.map(({ field, descending }, index) => (
                  <div className={styles.sortRow} key={index}>
                    <label>
                      Sort by
                      <select
                        value={field}
                        onChange={(event) =>
                          setDefinition({
                            ...definition,
                            sort: definition.sort.map((entry, i) =>
                              i === index
                                ? { ...entry, field: event.target.value as keyof typeof smartSorts }
                                : entry,
                            ),
                          })
                        }
                      >
                        {Object.entries(smartSorts).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Direction
                      <select
                        value={descending ? "desc" : "asc"}
                        onChange={(event) =>
                          setDefinition({
                            ...definition,
                            sort: definition.sort.map((entry, i) =>
                              i === index
                                ? { ...entry, descending: event.target.value === "desc" }
                                : entry,
                            ),
                          })
                        }
                      >
                        <option value="asc">Ascending</option>
                        <option value="desc">Descending</option>
                      </select>
                    </label>
                    <button
                      type="button"
                      className={artworkButton}
                      disabled={definition.sort.length === 1}
                      onClick={() =>
                        setDefinition({
                          ...definition,
                          sort: definition.sort.filter((_, i) => i !== index),
                        })
                      }
                    >
                      Remove sort
                    </button>
                  </div>
                ))}
                <div className={styles.sortRow}>
                  <button
                    type="button"
                    className={artworkButton}
                    data-add-sort
                    disabled={definition.sort.length >= Object.keys(smartSorts).length}
                    onClick={() =>
                      setDefinition({
                        ...definition,
                        sort: [...definition.sort, { field: "title", descending: false }],
                      })
                    }
                  >
                    Add sort
                  </button>
                  <label>
                    Track limit
                    <input
                      aria-label="Track limit"
                      aria-invalid={invalidLimit}
                      type="number"
                      min={1}
                      value={definition.limit ?? ""}
                      placeholder="Unlimited"
                      onChange={(event) =>
                        setDefinition({
                          ...definition,
                          limit: event.target.value === "" ? undefined : event.target.valueAsNumber,
                        })
                      }
                    />
                  </label>
                </div>
                {invalidLimit && (
                  <small className={styles.error}>Enter a whole number above zero.</small>
                )}
              </div>
            </details>
          </section>
          <section className={styles.previewPanel}>
            <h4>Preview</h4>
            <p role="status">
              {!valid
                ? "Complete the rules and sort options to see matches."
                : !current
                  ? "Checking matches…"
                  : !current.result
                    ? "Couldn’t load the preview."
                    : current.result.missingSources.length
                      ? "A regular playlist used by a rule is unavailable."
                      : `${current.result.total} ${current.result.total === 1 ? "match" : "matches"}${current.result.total !== current.result.count ? ` · ${current.result.count} in playlist` : ""}`}
            </p>
            {!!current?.result?.paths.length && (
              <ul className={styles.preview} tabIndex={0} aria-label="Matching songs">
                {current.result.paths.map((path) => (
                  <li key={path} title={path}>
                    {songNames.get(path) || path}
                  </li>
                ))}
              </ul>
            )}
            {current?.result && current.result.count > current.result.paths.length && (
              <small>Showing the first {current.result.paths.length} tracks.</small>
            )}
          </section>
        </div>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        <div className={styles.footer}>
          <button type="button" className={artworkButton} disabled={saving} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={styles.save} disabled={saving}>
            {saving ? "Saving…" : "Save Smart Playlist"}
          </button>
        </div>
      </form>
    </ArtworkDialog>
  );
}
