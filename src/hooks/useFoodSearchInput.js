import { useCallback, useEffect, useRef } from 'react';
import { Keyboard } from 'react-native';

// Tab screens stay mounted: reset search on an actual navigation blur.
export default function useFoodSearchInput({ navigation, inputRef, query, setQuery, setSearching }) {
  const queryRef = useRef(query);
  queryRef.current = query;
  const selectionFrame = useRef(null);
  const cancelSelection = useCallback(() => {
    if (selectionFrame.current !== null) cancelAnimationFrame(selectionFrame.current);
    selectionFrame.current = null;
  }, []);

  useEffect(() => {
    const unsubscribe = navigation.addListener('blur', () => {
      cancelSelection();
      inputRef.current?.blur();
      setQuery('');
      setSearching(false);
      navigation.setParams({ openSearch: undefined, searchAll: undefined });
      Keyboard.dismiss();
    });
    return () => { unsubscribe(); cancelSelection(); };
  }, [navigation, inputRef, setQuery, setSearching, cancelSelection]);

  const selectAll = useCallback(() => {
    cancelSelection();
    const focusedQuery = queryRef.current;
    if (!focusedQuery.length) return;
    // Never select characters entered after focus while this frame was pending.
    selectionFrame.current = requestAnimationFrame(() => {
      selectionFrame.current = null;
      if (queryRef.current !== focusedQuery) return;
      inputRef.current?.setNativeProps({ selection: { start: 0, end: focusedQuery.length } });
    });
  }, [inputRef, cancelSelection]);

  const blurInput = useCallback(() => {
    cancelSelection();
    inputRef.current?.blur();
    Keyboard.dismiss();
  }, [inputRef, cancelSelection]);

  const changeQuery = useCallback(value => {
    cancelSelection();
    queryRef.current = value;
    setQuery(value);
  }, [cancelSelection, setQuery]);

  return { selectAll, blurInput, changeQuery };
}
