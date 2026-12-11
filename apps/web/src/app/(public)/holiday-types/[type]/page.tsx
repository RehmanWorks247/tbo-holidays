import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { CollectionPage } from '@/features/holidays/holiday-collections';
import { holidayTypes } from '@/features/holidays/holiday-types';
import { absoluteSiteUrl } from '@/services/api/hotels.server';

type Props = { params: Promise<{ type: string }> };
async function categoryFor(params: Props['params']) {
  const { type } = await params;
  return holidayTypes.find((category) => category.slug === type) ?? notFound();
}
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const category = await categoryFor(params);
  return {
    title: category.title,
    description: category.description,
    alternates: { canonical: absoluteSiteUrl(`/holiday-types/${category.slug}`) },
  };
}
export default async function HolidayCategoryPage({ params }: Props) {
  const category = await categoryFor(params);
  return <CollectionPage category={category} today={new Date().toISOString().slice(0, 10)} />;
}
