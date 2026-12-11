import {
  type PlaceResolveRequest,
  placeResolveRequestSchema,
  type PlaceSuggestionsQuery,
  placeSuggestionsQuerySchema,
} from '@hotel/contracts';
import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';

import { Public } from '../../common/decorators/public.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { PlacesService } from './places.service';

@Public()
@Throttle({ default: { limit: 30, ttl: 60000 } })
@Controller('hotels/places')
export class PlacesController {
  constructor(private readonly places: PlacesService) {}
  @Get('suggestions') suggestions(
    @Query(new ZodValidationPipe(placeSuggestionsQuerySchema)) query: PlaceSuggestionsQuery,
  ) {
    return this.places.suggestions(query);
  }
  @Post('resolve') resolve(
    @Body(new ZodValidationPipe(placeResolveRequestSchema)) input: PlaceResolveRequest,
  ) {
    return this.places.resolve(input);
  }
}
