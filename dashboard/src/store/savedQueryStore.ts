import { create } from 'zustand';
import {
  addSavedQuery,
  deleteSavedQuery,
  loadSavedQueries,
  persistSavedQueries,
  renameSavedQuery,
  type MutationResult,
  type SavedQuery,
  type SavedQueryFilters,
} from '../utils/savedQueries';

interface SavedQueryState {
  queries: SavedQuery[];
  save: (name: string, filters: SavedQueryFilters) => MutationResult;
  rename: (id: string, name: string) => MutationResult;
  remove: (id: string) => void;
  /** Re-reads localStorage (used by tests and cross-tab sync). */
  reload: () => void;
}

export const useSavedQueryStore = create<SavedQueryState>((set, get) => ({
  queries: loadSavedQueries(),

  save: (name, filters) => {
    const result = addSavedQuery(get().queries, name, filters);
    if (result.ok) {
      persistSavedQueries(result.queries);
      set({ queries: result.queries });
    }
    return result;
  },

  rename: (id, name) => {
    const result = renameSavedQuery(get().queries, id, name);
    if (result.ok) {
      persistSavedQueries(result.queries);
      set({ queries: result.queries });
    }
    return result;
  },

  remove: (id) => {
    const next = deleteSavedQuery(get().queries, id);
    persistSavedQueries(next);
    set({ queries: next });
  },

  reload: () => set({ queries: loadSavedQueries() }),
}));
