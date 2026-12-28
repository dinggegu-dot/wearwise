import { z } from 'zod';
import { combinationKey, completeOutfit } from '@/modules/recommendation/choices';
import { garmentSnapshotSchema, outfitSnapshotSchema, type GarmentSnapshot } from '@/modules/session/schema';
import { isDateOnly } from '@/shared/domain/beijing-date';

export const wearLabels = {
  planned: '已选定', worn: '按这套穿了', changed: '换了一件', skipped: '没穿这套'
} as const;
export const daySchema = z.object({
  id: z.string().min(1),
  date: z.string().refine(isDateOnly),
  choice: outfitSnapshotSchema,
  status: z.enum(['planned', 'worn', 'changed', 'skipped']),
  change: z.object({ fromId: z.string().min(1), to: garmentSnapshotSchema }).strict().optional(),
  revision: z.number().int().positive(),
  updatedAt: z.string().datetime()
}).strict().refine(({ choice, status, change }) => {
  const { garmentIds, snapshots } = choice;
  if (!completeOutfit(snapshots) || new Set(garmentIds).size !== garmentIds.length ||
      combinationKey(garmentIds) !== combinationKey(snapshots.map(s => s.id))) return false;
  return status === 'changed'
    ? !!change && !garmentIds.includes(change.to.id) &&
      snapshots.some(g => g.id === change.fromId && g.category === change.to.category)
    : !change;
}, '当天记录须是一套完整搭配，替换时只改同一位置。');

export type WearDay = z.infer<typeof daySchema>;
export type WearStatus = WearDay['status'];
export type Change = { fromId: string; toId: string };
export function displayedItems(day: WearDay): GarmentSnapshot[] {
  return day.choice.snapshots.map(g => day.change?.fromId === g.id ? day.change.to : g);
}
export function savedImages(day: WearDay) {
  return [...day.choice.snapshots.map(g => g.imageId), ...(day.change ? [day.change.to.imageId] : [])];
}

export const dayPrefix = 'wear.day.';
export function confirmedEntries(day:WearDay) {
  return day.status === 'worn' || day.status === 'changed'
    ? displayedItems(day).map(g => ({ garmentId:g.id, date:day.date })) : [];
}
