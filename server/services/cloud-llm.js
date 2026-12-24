const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const pick = (map, type) =>
  [...map.keys()].find((p) => p.startsWith(`[${type}_`));

export async function callCloudLLM(offuscatedText, map, context = {}) {
  // Demo evidence: this is the exact payload a real cloud LLM would see.
  console.log('[cloud-llm] payload saliente (ofuscado):\n' + offuscatedText);
  await sleep(800);

  const monto = pick(map, 'MONTO');
  const margen = pick(map, 'MARGEN');
  const sku = pick(map, 'SKU_MR');
  const proveedor = pick(map, 'PROVEEDOR');

  let response;
  let urlProtocolo = '';

  if (monto && margen) {
    response =
      `Analicé la cotización${proveedor ? ` de ${proveedor}` : ''}: el precio ` +
      `ofertado es ${monto} con un margen de ${margen}. Para decidir si cumple ` +
      `el mínimo interno, compará ese margen contra tu umbral — los valores ` +
      `exactos permanecen protegidos. En general, si el margen ofertado supera ` +
      `el mínimo, la oferta es viable; si queda por debajo, conviene renegociar ` +
      `precio o volumen antes de aceptar.`;
    urlProtocolo = 'https://intranet.ejemplo.com/protocolo-precios';
  } else if (sku) {
    response =
      `Para evaluar alternativas de ${sku}, compará costo unitario, lead time ` +
      `y confiabilidad entre proveedores. Recomendación: pedí cotización a al ` +
      `menos dos alternativas y contrastalas con el proveedor actual antes de ` +
      `cambiar.`;
  } else {
    response =
      'Analicé tu consulta. Sin más contexto interno disponible, la sugerencia ' +
      'general es documentar la decisión y escalarla al responsable del área ' +
      'si involucra condiciones comerciales nuevas.';
  }

  return { response, urlProtocolo };
}
