import type { ApiErrorCode } from './contract';

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;

  constructor(status: number, code: ApiErrorCode, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const MESSAGES = {
  invalidParams: 'Usa ?url=<URL del producto> o ?store=<tienda>&sku=<SKU>, no los dos a la vez.',
  invalidSku: 'El SKU debe tener solo dígitos (máximo 20).',
  invalidUrl: 'La URL del producto no es válida.',
  httpsOnly: 'La URL debe empezar con https://.',
  notProductPage: 'La URL no es de una página de producto',
  unsupportedStore: 'Esta tienda no está soportada.',
  notTrackedYet: 'Este producto todavía no está en nuestro historial.',
  notFound: 'Ruta no encontrada.',
  methodNotAllowed: 'Método no permitido. Usa GET.',
  internal: 'Ocurrió un error interno. Intenta de nuevo más tarde.',
} as const;

export const invalidParams = (message: string = MESSAGES.invalidParams) =>
  new ApiError(400, 'invalid_params', message);
export const unsupportedStore = () => new ApiError(400, 'unsupported_store', MESSAGES.unsupportedStore);
export const notTrackedYet = () => new ApiError(404, 'not_tracked_yet', MESSAGES.notTrackedYet);
export const notFound = () => new ApiError(404, 'not_found', MESSAGES.notFound);
export const methodNotAllowed = () => new ApiError(405, 'method_not_allowed', MESSAGES.methodNotAllowed);
export const internalError = () => new ApiError(500, 'internal', MESSAGES.internal);
