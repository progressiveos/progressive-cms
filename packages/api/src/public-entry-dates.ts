// The argument is a static SQL expression. User data always travels as a value.
export function publicEntryDateSql(value: string): string {
  // The silent calendar parser is available on PostgreSQL 14. Apply ISO time
  // and offset separately to match the Content datetime field's range.
  const date = `(jsonb_path_query_first(
    to_jsonb(left(${value}, 10)), 'strict $.datetime()', '{}'::jsonb, true
  ) #>> '{}')::date`;
  const offset = `right(${value}, 6)`;
  return `COALESCE(
    CASE WHEN ${value} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}(T([01][0-9]|2[0-3]):[0-5][0-9]:([0-5][0-9]|60)([.][0-9]{1,6})?(Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9]))?$'
          AND left(${value}, 4) <> '0000'
      THEN (${date}::timestamp AT TIME ZONE 'UTC') +
        CASE WHEN length(${value}) = 10 THEN interval '0' ELSE make_interval(
          hours => substr(${value}, 12, 2)::int,
          mins => substr(${value}, 15, 2)::int,
          secs => substring(${value} FROM ':([0-9]{2}([.][0-9]{1,6})?)(Z|[+-])')::double precision
        ) END -
        CASE WHEN right(${value}, 1) = 'Z' OR length(${value}) = 10 THEN interval '0'
          ELSE make_interval(hours => substr(${offset}, 2, 2)::int, mins => right(${offset}, 2)::int)
            * CASE WHEN left(${offset}, 1) = '-' THEN -1 ELSE 1 END
        END
    END,
    p.first_published_at
  )`;
}

export function utcDateTextSql(instant: string): string {
  return `((to_jsonb((${instant}) AT TIME ZONE 'UTC') #>> '{}') || 'Z')`;
}
