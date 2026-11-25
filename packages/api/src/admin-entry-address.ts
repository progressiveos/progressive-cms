// Site-scoped editorial address projection. Callers join `sites site` to
// their configured site and keep the publication pointer independent.
export const adminEntryRouteJoins = `
     LEFT JOIN domain_bindings domain ON domain.site_id = site.id AND domain.is_primary
     LEFT JOIN LATERAL (
       SELECT r.path, r.locale FROM routes r
       WHERE r.site_id = site.id AND site.home_entry_id IS DISTINCT FROM e.id
         AND r.target_type = 'entry' AND r.target_id = e.id::text
         AND (r.domain_binding_id = domain.id OR r.domain_binding_id IS NULL)
         AND r.retired_at IS NULL AND r.is_canonical
       ORDER BY (r.domain_binding_id IS NOT NULL) DESC, r.created_at DESC, r.id LIMIT 1
     ) rt ON TRUE`;
