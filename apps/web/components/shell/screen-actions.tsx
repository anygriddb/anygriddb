import type { LucideIcon } from "lucide-react";
import {
  createContext,
  use,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { ShortcutId } from "./shortcut-list";

/**
 * What the screen on view lets the reader do, offered by the command
 * palette: its toolbar's actions, a view's. A screen offers only what the
 * reader may run, so the palette never shows what would be refused.
 */
export type ScreenAction = {
  /** Stable, for the palette's list: `table.sort`. */
  id: string;
  label: string;
  /** More words that find it, besides its label. */
  keywords?: string;
  icon: LucideIcon;
  /** Its key, from the list the keyboard help shows. */
  shortcut?: ShortcutId;
  run: () => void;
};

type Source = () => readonly ScreenAction[];

/** The screens' actions, each source read when the palette opens. */
export type ScreenActions = {
  add: (source: Source) => () => void;
  read: () => ScreenAction[];
};

export function screenActions(): ScreenActions {
  const sources = new Set<Source>();
  return {
    add(source) {
      sources.add(source);
      return () => {
        sources.delete(source);
      };
    },
    read: () => [...sources].flatMap((source) => source()),
  };
}

const ScreenActionsContext = createContext<ScreenActions | null>(null);

export function ScreenActionsProvider(props: { children: ReactNode }) {
  const [actions] = useState(screenActions);
  return (
    <ScreenActionsContext value={actions}>
      {props.children}
    </ScreenActionsContext>
  );
}

/** Offers these actions to the palette while the component is drawn. */
export function useScreenActions(actions: readonly ScreenAction[]): void {
  const registry = use(ScreenActionsContext);
  const latest = useRef(actions);
  useEffect(() => {
    latest.current = actions;
  });
  useEffect(() => registry?.add(() => latest.current), [registry]);
}

/** What the screens offer now, read by the palette when it opens. */
export function useReadScreenActions(): () => ScreenAction[] {
  const registry = use(ScreenActionsContext);
  return registry ? registry.read : () => [];
}
