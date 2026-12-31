// Fields the request pipeline adds to every Fastify request.
import 'fastify';

declare module 'fastify' {
  interface FastifyRequest {
    erPath: string;
    erCaller: any;
    erClientIp?: string;
    erUploadSite?: any;
  }
  interface FastifyInstance {
    erConfig: any;
  }
}
