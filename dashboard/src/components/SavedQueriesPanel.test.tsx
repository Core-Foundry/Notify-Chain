import { fireEvent, render, screen } from '@testing-library/react';
import { SavedQueriesPanel } from './SavedQueriesPanel';
import { useEventStore } from '../store/eventStore';
import { useSavedQueryStore } from '../store/savedQueryStore';
import { SAVED_QUERIES_STORAGE_KEY } from '../utils/savedQueries';

const defaultFilters = {
  search: '',
  contractAddress: 'all',
  eventType: 'all',
  status: 'all' as const,
  dateFrom: '',
  dateTo: '',
  txHash: '',
  sortBy: 'newest' as const,
  topics: [],
};

function setFilters(partial: Partial<typeof defaultFilters>) {
  useEventStore.setState({ filters: { ...defaultFilters, ...partial } });
}

describe('SavedQueriesPanel', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useSavedQueryStore.setState({ queries: [] });
    setFilters({});
  });

  it('saves the current filters under a name and persists them', () => {
    setFilters({ search: 'revoked', status: 'unread' });
    render(<SavedQueriesPanel />);
    fireEvent.change(screen.getByLabelText('Save current filters as'), { target: { value: 'Unread revoked' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save query' }));

    expect(screen.getByRole('button', { name: 'Apply query Unread revoked' })).toBeInTheDocument();
    const stored = JSON.parse(window.localStorage.getItem(SAVED_QUERIES_STORAGE_KEY) ?? '[]');
    expect(stored[0].filters).toEqual(expect.objectContaining({ search: 'revoked', status: 'unread' }));
  });

  it('refuses to save an empty filter set or a blank name', () => {
    render(<SavedQueriesPanel />);
    fireEvent.change(screen.getByLabelText('Save current filters as'), { target: { value: 'Nothing' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save query' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/at least one filter/i);

    setFilters({ search: 'x' });
    fireEvent.change(screen.getByLabelText('Save current filters as'), { target: { value: '  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save query' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/enter a name/i);
  });

  it('restores a saved query into the event filters', () => {
    setFilters({ search: 'abc', eventType: 'notification_expired' });
    render(<SavedQueriesPanel />);
    fireEvent.change(screen.getByLabelText('Save current filters as'), { target: { value: 'Expired' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save query' }));

    setFilters({});
    expect(useEventStore.getState().filters.search).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Apply query Expired' }));
    expect(useEventStore.getState().filters).toEqual(
      expect.objectContaining({ search: 'abc', eventType: 'notification_expired' }),
    );
  });

  it('renames and deletes queries, rejecting duplicate names', () => {
    setFilters({ search: 'a' });
    render(<SavedQueriesPanel />);
    for (const n of ['One', 'Two']) {
      fireEvent.change(screen.getByLabelText('Save current filters as'), { target: { value: n } });
      fireEvent.click(screen.getByRole('button', { name: 'Save query' }));
    }

    fireEvent.click(screen.getByRole('button', { name: 'Rename query Two' }));
    fireEvent.change(screen.getByLabelText('New name for Two'), { target: { value: 'one' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/already exists/i);

    fireEvent.change(screen.getByLabelText('New name for Two'), { target: { value: 'Three' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
    expect(screen.getByRole('button', { name: 'Apply query Three' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete query Three' }));
    expect(screen.queryByRole('button', { name: 'Apply query Three' })).not.toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem(SAVED_QUERIES_STORAGE_KEY) ?? '[]')).toHaveLength(1);
  });
});
