import { redirect } from 'next/navigation'

export default async function Datahub() {
    redirect(`/consumptions/datahub/hourly`)
}