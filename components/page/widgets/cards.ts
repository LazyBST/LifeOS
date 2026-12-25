'use client';
import { createContext, type ReactNode } from 'react';
import type { WidgetType } from '@/lib/page/doc';

/** Cards the server draws for this page (deadlines, books, linked habits): shown inside their widget. */
export type PageCards = Partial<Record<WidgetType, ReactNode>>;
export const CardsContext = createContext<PageCards>({});
