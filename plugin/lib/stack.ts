/**
 * Layer order helper. CloudTAK re-stacks its own overlays with moveLayer (a basemap change,
 * reconcile, or reorder), which can put the basemap above plugin layers. Pure, so it can be
 * tested without a map.
 */

/**
 * The plugin's layers that must be moved so they sit directly below `before` (or on top when
 * there is none), in their current relative order. Empty when the order is already right.
 */
export function layersToRaise(ids: string[], mine: (id: string) => boolean, before?: string): string[] {
    const own = ids.filter(mine);
    if (!own.length) return [];
    const others = ids.filter((id) => !mine(id));
    const at = before ? others.indexOf(before) : others.length;
    // A missing anchor means it has not been drawn yet: leave the order alone.
    if (before && at < 0) return [];
    const wanted = [...others.slice(0, at), ...own, ...others.slice(at)];
    return wanted.every((id, i) => id === ids[i]) ? [] : own;
}
