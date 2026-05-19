import { Body, Controller, Post, HttpCode } from '@nestjs/common';
import {
  ApiOperation,
  ApiResponse,
  ApiTags,
  ApiBody,
  ApiSecurity,
  ApiHeader,
} from '@nestjs/swagger';
import { ProcessRequestDto } from './dto/process-request.dto';
import { ProcessService } from './process.service';
import {
  ProcessResponse,
  ProcessBalanceResponse,
  ProcessActionsResponse,
} from './process.types';

@Controller('aggregator/takehome')
@ApiTags('Aggregator')
export class ProcessController {
  constructor(private readonly processService: ProcessService) {}

  @Post('process')
  @HttpCode(201)
  @ApiSecurity('hmac-sha256')
  @ApiHeader({
    name: 'Authorization',
    required: true,
    description:
      'HMAC-SHA256 signature. Format: "HMAC-SHA256 <hex_signature>" where signature is HMAC-SHA256(raw_request_body, HMAC_SHARED_SECRET)',
    example:
      'HMAC-SHA256 6b86b273f526c69c533bcdacea30b7314189a3e38e7d11b4b3c5c3e3e3e3e3e3',
  })
  @ApiOperation({
    summary: 'Process balance lookups and round actions.',
    description:
      'Processes player actions (bets, wins, rollbacks) and returns updated balance with transaction details. Every request must be signed via HMAC-SHA256 over the raw request body. Missing/invalid signature returns 403.',
  })
  @ApiBody({
    type: ProcessRequestDto,
    examples: {
      balanceLookup: {
        summary: 'Balance lookup only',
        value: {
          user_id: 'player_123',
          currency: 'USD',
          game: 'slots_game_1',
        },
      },
      withActions: {
        summary: 'With bet actions',
        value: {
          user_id: 'player_123',
          currency: 'USD',
          game: 'slots_game_1',
          game_id: 'round_12345',
          finished: false,
          actions: [
            {
              action: 'bet',
              action_id: '550e8400-e29b-41d4-a716-446655440000',
              amount: 1000,
            },
          ],
        },
      },
    },
  })
  @ApiResponse({
    status: 201,
    description: 'Successfully processed request (balance only)',
    type: ProcessBalanceResponse,
  })
  @ApiResponse({
    status: 201,
    description: 'Successfully processed request (with transactions)',
    type: ProcessActionsResponse,
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid request body',
  })
  @ApiResponse({
    status: 500,
    description: 'Insufficient funds or server error',
  })
  public process(@Body() request: ProcessRequestDto): Promise<ProcessResponse> {
    return this.processService.process(request);
  }
}
