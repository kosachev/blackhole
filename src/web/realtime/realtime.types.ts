export type RealtimeAuthenticator = (token: string) => unknown | Promise<unknown>;

export type RealtimeRequestContext = {
  scope: unknown;
  connectionId: string;
};

export type RealtimeRequestHandler = (
  context: RealtimeRequestContext,
  payload: unknown,
) => unknown | Promise<unknown>;

export type RealtimeRequestHandlerOptions = {
  authorize?: (scope: unknown) => boolean;
};

export type RealtimeTopicOptions = {
  authorize?: (scope: unknown) => boolean;
  filter?: (scope: unknown, data: unknown) => unknown;
};

export type RealtimeEndpointHandle = {
  registerHandler(
    method: string,
    handler: RealtimeRequestHandler,
    options?: RealtimeRequestHandlerOptions,
  ): void;
  registerTopic(topic: string, options?: RealtimeTopicOptions): void;
  publish(topic: string, data: unknown): void;
};
