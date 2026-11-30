/**
 * Air Aware: the one optional server route, for 3D pre-flight objects in a Data Sync.
 *
 * Everything else in the plugin reads through CloudTAK's plugin proxy. CloudTAK's GeoJSON to
 * CoT conversion has no height field, so shapes submitted through the core route arrive flat.
 * Without this file the plugin still sends them, flat.
 *
 * One self-contained file on purpose: CloudTAK loads every file in api/stateless/routes/ as a
 * router. The name matches the 2.x relay, so installing it replaces that file.
 */
import { Type } from '@sinclair/typebox';
import Schema from '@openaddresses/batch-schema';
import Err from '@openaddresses/batch-error';
import Auth from '../../common/auth.js';
import type ConfigStateless from '../config.js';
import { Feature } from '@tak-ps/node-cot';
import MissionPackage, { resolveFeatures } from '../lib/mission-package.js';
import MissionControl from '../lib/control/mission.js';

export default async function router(schema: Schema, config: ConfigStateless): Promise<void> {
    // Adds the CoT <height> detail TAK clients extrude from.
    const missionControl = new MissionControl(config);

    await schema.put('/plugin/air-aware/mission/:guid/cot', {
        name: 'Air Aware Mission Features',
        group: 'AirAware',
        description: 'Submit map objects to a Data Sync, with a height in meters for the 3D shapes',
        params: Type.Object({
            guid: Type.String()
        }),
        body: Type.Object({
            features: Type.Array(Feature.InputFeature, { minItems: 1, maxItems: 100 }),
            heights: Type.Record(Type.String(), Type.Number({ exclusiveMinimum: 0, maximum: 30000 }))
        }),
        res: Type.Object({
            uids: Type.Array(Type.String())
        }),
        // The same permissions CloudTAK's own mission submit route requires.
        security: Auth.security(['mission:read', 'mission-feature:create'])
    }, async (req, res) => {
        try {
            const { username, api, opts } = await missionControl.scoped(req, req.params.guid);

            const resolved = await resolveFeatures(req.body.features);
            for (const cot of resolved.cots) {
                const height = req.body.heights[cot.uid()];
                if (height === undefined) continue;
                cot.raw.event.detail ??= {};
                cot.raw.event.detail.height = { _attributes: { value: height }, _text: height };
                // "Altitude unknown": the shape sits on the ground, not at the ellipsoid.
                cot.raw.event.point._attributes.hae = 9999999;
            }

            const missionPkg = await MissionPackage.from(resolved, { username });
            try {
                await missionPkg.upload(api, req.params.guid, opts);
                res.json({ uids: await missionPkg.confirm(api, req.params.guid, opts) });
            } finally {
                await missionPkg.destroy();
            }
        } catch (err) {
            Err.respond(err, res);
        }
    });
}
