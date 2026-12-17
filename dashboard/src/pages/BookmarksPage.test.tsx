import { fireEvent, render, screen } from '@testing-library/react';
import { BookmarksPage } from './BookmarksPage';
import { BookmarkButton } from '../components/BookmarkButton';
import { useBookmarkStore } from '../store/bookmarkStore';
import type { BlockchainEvent } from '../types/event';

const event: BlockchainEvent = {
  eventId: 'evt-1',
  contractAddress: 'CABCDEFGHIJKLMNOP',
  eventName: 'notification_scheduled',
  ledger: 42,
  type: 'contract',
  topic: [],
  value: '',
  receivedAt: 1_700_000_000_000,
};

describe('Bookmarks', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useBookmarkStore.setState({ bookmarks: [] });
  });

  it('toggles a bookmark from the button without triggering parent clicks', () => {
    const parentClick = jest.fn();
    render(
      <div onClick={parentClick}>
        <BookmarkButton event={event} />
      </div>,
    );
    const button = screen.getByRole('button', { name: 'Bookmark event' });
    expect(button).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(parentClick).not.toHaveBeenCalled();
    expect(useBookmarkStore.getState().bookmarks).toHaveLength(1);

    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-pressed', 'false');
    expect(useBookmarkStore.getState().bookmarks).toHaveLength(0);
  });

  it('shows an empty state when nothing is bookmarked', () => {
    render(<BookmarksPage />);
    expect(screen.getByText('No bookmarked events')).toBeInTheDocument();
  });

  it('lists bookmarks with a deep link, filters and removes them', () => {
    useBookmarkStore.getState().toggleBookmark(event);
    useBookmarkStore.getState().toggleBookmark({ ...event, eventId: 'evt-2', eventName: 'other_event' });
    render(<BookmarksPage />);

    const link = screen.getAllByRole('link', { name: /open details/i })[0];
    expect(link.getAttribute('href')).toContain('eventId=evt-');
    expect(link.getAttribute('href')).toContain('#explorer');

    fireEvent.change(screen.getByLabelText('Filter bookmarks'), { target: { value: 'other_event' } });
    expect(screen.getAllByRole('listitem')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: /remove bookmark for other_event/i }));
    expect(useBookmarkStore.getState().bookmarks.map((b) => b.eventId)).toEqual(['evt-1']);
  });

  it('renders bookmarks with missing metadata safely', () => {
    useBookmarkStore.setState({
      bookmarks: [
        { eventId: 'x', contractAddress: '', eventName: null, type: '', ledger: null, receivedAt: null, bookmarkedAt: 0 },
      ],
    });
    render(<BookmarksPage />);
    expect(screen.getByText('Unknown event')).toBeInTheDocument();
    expect(screen.getByText('Unknown contract')).toBeInTheDocument();
    expect(screen.getByText('Ledger unknown')).toBeInTheDocument();
  });
});
