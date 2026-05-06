import type { BuiltMemory } from '../types/sdk/memory';
import type { AgentDbMessage } from '../types/sdk/message';
import type { BuiltObservationStore, ObservationCursor, ScopeKind } from '../types/sdk/observation';

/**
 * Read the cursor for a scope and fetch the message delta the observer has
 * not yet processed. The store's `getMessagesForScope` decides how to
 * interpret the cursor for the given scope — `'thread'` advances by `seq`,
 * cross-thread scopes (`'resource'` / `'agent'`) by `createdAt`.
 *
 * Returns the messages in ascending order (so the last element is the most
 * recently appended) along with the cursor that was read — `null` when no
 * cursor exists yet, in which case the full scope history is returned.
 */
export async function getDeltaSinceCursor(
	store: BuiltMemory & BuiltObservationStore,
	scopeKind: ScopeKind,
	scopeId: string,
): Promise<{ messages: AgentDbMessage[]; cursor: ObservationCursor | null }> {
	const cursor = await store.getCursor(scopeKind, scopeId);
	const messages = await store.getMessagesForScope(
		scopeKind,
		scopeId,
		cursor
			? scopeKind === 'thread'
				? { sinceSeq: cursor.lastObservedSeq }
				: { sinceCreatedAt: cursor.lastObservedAt ?? undefined }
			: undefined,
	);
	return { messages, cursor };
}

/**
 * Upsert the cursor for a scope from the last observed message. Should be
 * called only after the observer has successfully written its rows for the
 * delta — a crash between writes and cursor advance is replay-safe (the
 * next run reprocesses the same delta).
 *
 * Both `lastObservedSeq` and `lastObservedAt` are populated. `seq` may be
 * absent on cross-thread scopes if a backend ever omits it; we fall back to
 * `0` in that case since cross-thread cursors advance by `lastObservedAt`.
 */
export async function advanceCursor(
	store: BuiltObservationStore,
	scopeKind: ScopeKind,
	scopeId: string,
	lastMessage: AgentDbMessage,
	now: Date = new Date(),
): Promise<ObservationCursor> {
	if (scopeKind === 'thread' && lastMessage.seq === undefined) {
		throw new Error(
			'advanceCursor requires a message with `seq` set for thread-scoped cursors; messages from BuiltMemory.getMessages() expose it.',
		);
	}
	const cursor: ObservationCursor = {
		scopeKind,
		scopeId,
		lastObservedMessageId: lastMessage.id,
		lastObservedSeq: lastMessage.seq ?? 0,
		lastObservedAt: lastMessage.createdAt,
		updatedAt: now,
	};
	await store.setCursor(cursor);
	return cursor;
}
