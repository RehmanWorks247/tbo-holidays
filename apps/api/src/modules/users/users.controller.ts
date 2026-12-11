import {
  type FavoritesQuery,
  favoritesQuerySchema,
  type UpdateProfileRequest,
  updateProfileRequestSchema,
} from '@hotel/contracts';
import { Body, Controller, Delete, Get, Param, Patch, Put, Query } from '@nestjs/common';
import { z } from 'zod';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedUser } from '../../common/types/authenticated-request';
import { FavoritesService } from './favorites.service';
import { UsersService } from './users.service';

@Controller('users')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly favorites: FavoritesService,
  ) {}
  @Get('me/favorites/ids')
  favoriteIds(@CurrentUser() user: AuthenticatedUser) {
    return this.favorites.ids(user.id);
  }
  @Get('me/favorites')
  listFavorites(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(favoritesQuerySchema)) query: FavoritesQuery,
  ) {
    return this.favorites.list(user.id, query);
  }
  @Put('me/favorites/:hotelId')
  saveFavorite(
    @CurrentUser() user: AuthenticatedUser,
    @Param('hotelId', new ZodValidationPipe(z.string().regex(/^[1-9]\d{0,15}$/))) hotelId: string,
  ) {
    return this.favorites.save(user.id, hotelId);
  }
  @Delete('me/favorites/:hotelId')
  removeFavorite(
    @CurrentUser() user: AuthenticatedUser,
    @Param('hotelId', new ZodValidationPipe(z.string().regex(/^[1-9]\d{0,15}$/))) hotelId: string,
  ) {
    return this.favorites.remove(user.id, hotelId);
  }
  @Get('me')
  getMe(@CurrentUser() user: AuthenticatedUser) {
    return this.users.getProfile(user);
  }
  @Patch('me')
  updateMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(updateProfileRequestSchema)) input: UpdateProfileRequest,
  ) {
    return this.users.updateProfile(user, input);
  }
}
