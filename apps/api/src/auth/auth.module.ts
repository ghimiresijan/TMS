import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { APP_ENV, AppEnv } from '../config/env';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { ConsoleMail, MailPort } from './mail.port';

@Module({
  imports: [JwtModule.registerAsync({
    global: true, inject: [APP_ENV],
    useFactory: (env: AppEnv) => ({ secret: env.jwtSecret, signOptions: { expiresIn: env.accessTtlSeconds, algorithm: 'HS256' }, verifyOptions: { algorithms: ['HS256'] } }),
  })],
  controllers: [AuthController],
  providers: [AuthService, { provide: MailPort, useClass: ConsoleMail }],
  exports: [AuthService],
})
export class AuthModule {}
