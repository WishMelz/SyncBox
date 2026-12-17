import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MessagesModule } from '../messages/messages.module';
import { ConversationsService } from './conversations.service';
import { ConversationsController } from './conversations.controller';
import { ContentLengthGuard } from './content-length.guard';

@Module({
  imports: [AuthModule, MessagesModule],
  controllers: [ConversationsController],
  providers: [ConversationsService, ContentLengthGuard],
})
export class ConversationsModule {}
