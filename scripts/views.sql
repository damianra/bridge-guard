-- Analysis views for BridgeGuard's semantic layer (TASK 27).
-- Run against the mercadoraiz-db database:
--   podman exec -i mercadoraiz-db psql -U mercadoraiz -d mercadoraiz-db < scripts/views.sql
-- The views own the aggregation contract: analysis tools read these
-- instead of raw joins so internal schema changes don't leak into
-- tool output shapes.

CREATE OR REPLACE VIEW v_ventas_producto AS
SELECT p.id AS producto_id, p.sku, p.nombre, p.categoria,
       coalesce(sum(v.unidades), 0)::int AS unidades_total,
       count(v.id)::int AS registros,
       coalesce(sum(v.unidades) FILTER (WHERE v.canal = 'POS'), 0)::int AS u_pos,
       coalesce(sum(v.unidades) FILTER (WHERE v.canal = 'WEB'), 0)::int AS u_web,
       coalesce(sum(v.unidades) FILTER (WHERE v.canal = 'MAYOR'), 0)::int AS u_mayor,
       min(v.fecha) AS fecha_desde,
       max(v.fecha) AS fecha_hasta
FROM productos p
LEFT JOIN ventas v ON v.producto_id = p.id
GROUP BY p.id, p.sku, p.nombre, p.categoria;

CREATE OR REPLACE VIEW v_proveedor_scorecard AS
SELECT pr.id, pr.nombre, pr.contacto, pr.confiabilidad_pct,
       pr.tiempo_entrega_dias, pr.tiempo_entrega_min_dias,
       pr.tiempo_entrega_max_dias, pr.pedido_minimo_monto,
       pr.costo_envio, pr.categorias_cubiertas, pr.activo,
       count(oc.id)::int AS total_ordenes,
       coalesce(sum(oc.monto_total), 0)::float AS monto_total,
       count(oc.id) FILTER (WHERE oc.estado = 'RECIBIDA')::int AS recibidas,
       count(oc.id) FILTER (WHERE oc.estado = 'PENDIENTE_APROBACION')::int AS pendientes,
       count(oc.id) FILTER (WHERE oc.estado = 'RECHAZADA')::int AS rechazadas
FROM proveedores pr
LEFT JOIN ordenes_compra oc ON oc.proveedor_id = pr.id
GROUP BY pr.id;

CREATE OR REPLACE VIEW v_precios_competencia_actual AS
SELECT DISTINCT ON (pc.producto_id, pc.cadena)
       pc.producto_id, pc.cadena, pc.precio, pc.precio_lista, pc.fecha_snapshot
FROM precios_competencia pc
ORDER BY pc.producto_id, pc.cadena, pc.fecha_snapshot DESC;
