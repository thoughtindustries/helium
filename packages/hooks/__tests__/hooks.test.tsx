import React, { useRef } from 'react';
import { act, fireEvent, render, renderHook } from '@testing-library/react';
import usePrevious from '../src/use-previous';
import useWindowEventListener from '../src/use-window-event-listener';
import useOnClickOutside from '../src/use-on-click-outside';
import useMedia from '../src/use-media';
import useScreenSize, { ScreenSize } from '../src/use-screen-size';

type Listener = () => void;

// jsdom has no matchMedia; this one lets a test flip which queries match.
const mockMatchMedia = (matching: string[]) => {
  const lists = new Map<string, { matches: boolean; listeners: Set<Listener> }>();
  window.matchMedia = jest.fn((query: string) => {
    const entry = lists.get(query) ?? { matches: matching.includes(query), listeners: new Set() };
    lists.set(query, entry);
    return {
      get matches() {
        return entry.matches;
      },
      addEventListener: (_: string, l: Listener) => entry.listeners.add(l),
      removeEventListener: (_: string, l: Listener) => entry.listeners.delete(l)
    } as unknown as MediaQueryList;
  });
  return {
    set(query: string, matches: boolean) {
      const entry = lists.get(query);
      if (!entry) throw new Error(`matchMedia was never called with ${query}`);
      entry.matches = matches;
      act(() => entry.listeners.forEach(l => l()));
    },
    listenerCount: () => [...lists.values()].reduce((n, e) => n + e.listeners.size, 0)
  };
};

describe('@thoughtindustries/hooks', () => {
  describe('usePrevious', () => {
    it('returns the value from the previous render', () => {
      const { result, rerender } = renderHook(({ value }) => usePrevious(value), {
        initialProps: { value: 1 }
      });
      expect(result.current).toBeUndefined();
      rerender({ value: 2 });
      expect(result.current).toBe(1);
      rerender({ value: 3 });
      expect(result.current).toBe(2);
    });
  });

  describe('useWindowEventListener', () => {
    it('calls the latest handler and detaches on unmount', () => {
      const first = jest.fn();
      const second = jest.fn();
      const { rerender, unmount } = renderHook(
        ({ handler }) => useWindowEventListener('resize', handler),
        { initialProps: { handler: first } }
      );

      fireEvent(window, new Event('resize'));
      expect(first).toHaveBeenCalledTimes(1);

      rerender({ handler: second });
      fireEvent(window, new Event('resize'));
      expect(first).toHaveBeenCalledTimes(1);
      expect(second).toHaveBeenCalledTimes(1);

      unmount();
      fireEvent(window, new Event('resize'));
      expect(second).toHaveBeenCalledTimes(1);
    });
  });

  describe('useOnClickOutside', () => {
    const Box = ({ onOutside }: { onOutside: () => void }) => {
      const ref = useRef<HTMLDivElement>(null);
      useOnClickOutside(ref, onOutside);
      return (
        <div>
          <div ref={ref} data-testid="inside">
            <span data-testid="child">child</span>
          </div>
          <span data-testid="outside">outside</span>
        </div>
      );
    };

    it.each(['pointerDown', 'mouseDown'] as const)(
      'fires only for %s events outside the element',
      event => {
        const onOutside = jest.fn();
        const { getByTestId } = render(<Box onOutside={onOutside} />);

        fireEvent[event](getByTestId('inside'));
        fireEvent[event](getByTestId('child'));
        expect(onOutside).not.toHaveBeenCalled();

        fireEvent[event](getByTestId('outside'));
        expect(onOutside).toHaveBeenCalledTimes(1);
      }
    );
  });

  describe('useMedia', () => {
    const queries = ['(min-width: 100px)', '(min-width: 50px)'];
    const values = ['large', 'medium'];

    it('returns the value of the first matching query', () => {
      mockMatchMedia(['(min-width: 50px)']);
      const { result } = renderHook(() => useMedia(queries, values, 'small'));
      expect(result.current).toBe('medium');
    });

    it('returns the default when nothing matches', () => {
      mockMatchMedia([]);
      const { result } = renderHook(() => useMedia(queries, values, 'small'));
      expect(result.current).toBe('small');
    });

    it('updates on media changes and cleans up listeners', () => {
      const media = mockMatchMedia([]);
      const { result, unmount } = renderHook(() => useMedia(queries, values, 'small'));

      media.set('(min-width: 100px)', true);
      expect(result.current).toBe('large');

      unmount();
      expect(media.listenerCount()).toBe(0);
    });
  });

  describe('useScreenSize', () => {
    it('maps the widest matching breakpoint to a screen size', () => {
      mockMatchMedia(['(min-width: 64.063em)', '(min-width: 48.063em)']);
      const { result } = renderHook(() => useScreenSize());
      expect(result.current).toBe(ScreenSize.Large);
    });

    it('defaults to small', () => {
      mockMatchMedia([]);
      const { result } = renderHook(() => useScreenSize());
      expect(result.current).toBe(ScreenSize.Small);
    });
  });
});
