import { useState, type FormEvent } from 'react';
import { useEventStore } from '../store/eventStore';
import { useSavedQueryStore } from '../store/savedQueryStore';
import {
  isDefaultFilters,
  pickFilters,
  QUERY_NAME_ERROR_MESSAGES,
  type MutationResult,
  type SavedQuery,
} from '../utils/savedQueries';

/** Save, restore, rename and delete named event filter sets (#1290). */
export function SavedQueriesPanel() {
  const queries = useSavedQueryStore((state) => state.queries);
  const save = useSavedQueryStore((state) => state.save);
  const rename = useSavedQueryStore((state) => state.rename);
  const remove = useSavedQueryStore((state) => state.remove);

  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [status, setStatus] = useState('');

  const describe = (result: MutationResult): string | null =>
    result.ok
      ? null
      : result.error === 'limit'
        ? 'You have reached the saved query limit. Delete one to save another.'
        : result.error === 'not-found'
          ? 'That query no longer exists.'
          : QUERY_NAME_ERROR_MESSAGES[result.error];

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    const current = pickFilters(useEventStore.getState().filters);
    if (isDefaultFilters(current)) {
      setError('Set at least one filter before saving a query.');
      return;
    }
    const result = save(name, current);
    const message = describe(result);
    setError(message);
    if (!message) {
      setStatus(`Saved query “${name.trim()}”.`);
      setName('');
    }
  };

  const handleApply = (query: SavedQuery) => {
    useEventStore.setState((state) => ({
      filters: { ...state.filters, ...query.filters },
    }));
    setStatus(`Applied query “${query.name}”.`);
  };

  const handleRename = (e: FormEvent, query: SavedQuery) => {
    e.preventDefault();
    const message = describe(rename(query.id, editName));
    setEditError(message);
    if (!message) {
      setStatus(`Renamed query to “${editName.trim()}”.`);
      setEditingId(null);
    }
  };

  const handleDelete = (query: SavedQuery) => {
    remove(query.id);
    if (editingId === query.id) setEditingId(null);
    setStatus(`Deleted query “${query.name}”.`);
  };

  return (
    <section className="saved-queries" aria-label="Saved queries">
      <form className="saved-queries__form" onSubmit={handleSave} noValidate>
        <label htmlFor="saved-query-name">Save current filters as</label>
        <input
          id="saved-query-name"
          type="text"
          value={name}
          maxLength={80}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'saved-query-error' : undefined}
          placeholder="e.g. Failed deliveries this week"
        />
        <button type="submit">Save query</button>
        {error && (
          <p id="saved-query-error" role="alert" className="saved-queries__error">
            {error}
          </p>
        )}
      </form>

      {queries.length === 0 ? (
        <p className="saved-queries__empty">No saved queries yet.</p>
      ) : (
        <ul className="saved-queries__list">
          {queries.map((query) => (
            <li key={query.id} className="saved-queries__item">
              {editingId === query.id ? (
                <form onSubmit={(e) => handleRename(e, query)} noValidate>
                  <label htmlFor={`rename-${query.id}`} className="saved-queries__sr">
                    New name for {query.name}
                  </label>
                  <input
                    id={`rename-${query.id}`}
                    type="text"
                    value={editName}
                    maxLength={80}
                    autoFocus
                    onChange={(e) => {
                      setEditName(e.target.value);
                      setEditError(null);
                    }}
                  />
                  <button type="submit">Save name</button>
                  <button type="button" onClick={() => setEditingId(null)}>
                    Cancel
                  </button>
                  {editError && (
                    <p role="alert" className="saved-queries__error">
                      {editError}
                    </p>
                  )}
                </form>
              ) : (
                <>
                  <button
                    type="button"
                    className="saved-queries__apply"
                    onClick={() => handleApply(query)}
                    aria-label={`Apply query ${query.name}`}
                  >
                    {query.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(query.id);
                      setEditName(query.name);
                      setEditError(null);
                    }}
                    aria-label={`Rename query ${query.name}`}
                  >
                    Rename
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(query)}
                    aria-label={`Delete query ${query.name}`}
                  >
                    Delete
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="saved-queries__sr" role="status" aria-live="polite">
        {status}
      </p>
    </section>
  );
}
