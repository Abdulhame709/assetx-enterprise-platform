/**
 * Integration tests — asset form similarity (P1-2) and the asset-centric
 * locations/quantities panel (P1-4).
 */
import { createHarness, Harness } from './support/db.harness';

describe('Asset similarity + locations — integration', () => {
  let h: Harness;
  let userId: string;

  beforeAll(async () => {
    h = await createHarness();
    const user = await h.auth.register({ tenantId: h.tenantA, username: 'assetpanel', password: 'Pass123456' });
    userId = user.user.id;
  }, 180000);

  describe('live similarity warning (75/50)', () => {
    it('finds the exact and near names, warns at 75% and suggests from 50%', async () => {
      const exact = await h.assets.create({
        tenant_id: h.tenantA, name: 'Dell Latitude 5420', category_id: h.refA.category,
        location_id: h.refA.location, status_id: h.refA.status, quantity: 1,
      });
      await h.assets.create({
        tenant_id: h.tenantA, name: 'Dell Latitude 5421', category_id: h.refA.category,
        location_id: h.refA.location, status_id: h.refA.status, quantity: 1,
      });
      await h.assets.create({
        tenant_id: h.tenantA, name: 'Dell Latitude 7420', category_id: h.refA.category,
        location_id: h.refA.location, status_id: h.refA.status, quantity: 1,
      });

      const results = await h.assets.findSimilar(h.tenantA, 'Dell Latitude 5420');
      expect(results.length).toBeGreaterThanOrEqual(2);
      expect(results[0].name).toBe('Dell Latitude 5420');
      expect(results[0].similarity).toBe(1);
      expect(results[0].warning).toBe(true);
      for (const item of results) {
        expect(item.similarity).toBeGreaterThanOrEqual(0.5);
        expect(item.warning).toBe(item.similarity >= 0.75);
      }
    });

    it('excludes the asset being edited and ignores very short terms', async () => {
      const asset = await h.assets.create({
        tenant_id: h.tenantA, name: 'Canon Printer 9000', category_id: h.refA.category,
        location_id: h.refA.location, status_id: h.refA.status, quantity: 1,
      });
      const results = await h.assets.findSimilar(h.tenantA, 'Canon Printer 9000', asset.id);
      expect(results.find((item) => item.id === asset.id)).toBeUndefined();
      expect(await h.assets.findSimilar(h.tenantA, 'C')).toEqual([]);
    });
  });

  describe('locations & quantities panel', () => {
    it('returns the current location, inventory sightings and movement history', async () => {
      const destination = await h.locations.create({
        tenant_id: h.tenantA, name: 'Warehouse B', parent_id: h.refA.location, location_type: 'room',
      });
      const asset = await h.assets.create({
        tenant_id: h.tenantA, name: 'Panel Projector', category_id: h.refA.category,
        location_id: h.refA.location, status_id: h.refA.status, quantity: 3,
      });

      const { cycle } = await h.cycles.create(h.tenantA, 2052, { all: true });
      await h.cycles.start(cycle.id, h.tenantA);
      await h.records.record(cycle.id, h.tenantA, asset.id, { actual_quantity: 3 }, userId);

      const move = await h.movements.create(h.tenantA, {
        tenant_id: h.tenantA, asset_id: asset.id, movement_type: 'transfer',
        to_location_id: destination.id, quantity: 2, performed_by: userId,
      });
      await h.movements.approve(move.id, h.tenantA, userId);

      const locations = await h.assets.getLocations(asset.id, h.tenantA);
      expect(locations.total_quantity).toBe(3);
      expect(locations.current.location_id).toBe(destination.id);
      expect(locations.current.location_name).toBe('Warehouse B');
      expect(locations.inventory).toHaveLength(1);
      expect(locations.inventory[0].cycle_year).toBe(2052);
      expect(locations.inventory[0].actual_quantity).toBe(3);
      expect(locations.inventory[0].result).toBe('matched');
      expect(locations.movements).toHaveLength(1);
      expect(locations.movements[0].to_location).toBe('Warehouse B');
      expect(locations.movements[0].quantity).toBe(2);
      expect(locations.movements[0].status).toBe('approved');
    });

    it('rejects an unknown asset', async () => {
      await expect(
        h.assets.getLocations('00000000-0000-4000-8000-000000000001', h.tenantA),
      ).rejects.toThrow('ASSET_NOT_FOUND');
    });
  });
});
