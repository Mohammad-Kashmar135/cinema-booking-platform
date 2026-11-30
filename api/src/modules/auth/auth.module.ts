import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { GoogleAuthService } from './google.service';
import { JwtAuthGuard, PermissionsGuard } from './guards';
import { OtpService } from './otp.service';
import { TokenService } from './token.service';
import { UserContextService } from './user-context.service';

@Global()
@Module({
  imports: [JwtModule.register({})],
  controllers: [AuthController],
  providers: [AuthService, TokenService, OtpService, GoogleAuthService, UserContextService, JwtAuthGuard, PermissionsGuard],
  exports: [AuthService, TokenService, OtpService, UserContextService, JwtAuthGuard, PermissionsGuard, JwtModule],
})
export class AuthModule {}
