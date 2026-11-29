import { FlightRounded } from '@mui/icons-material'
import {
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  FormGroup,
  Typography,
} from '@mui/material'
import { Fragment, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EnhancedCard } from '@/components/home/enhanced-card'
import { useConnectionData } from '@/hooks/use-connection-data'
import { useProxiesData } from '@/providers/app-data-context'
import {
  airportTrafficDayKey,
  expandAirportNames,
  ingestAirportTraffic,
  resetAirportTraffic,
  setAirportTrafficGroups,
  setAirportTrafficNames,
  useAirportTrafficState,
} from '@/services/airport-traffic'
import parseTraffic from '@/utils/parse-traffic'

/**
 * Keeps airport traffic accounting running app-wide. Mounted once in the
 * layout: the home card only displays the counters, so accounting must
 * not depend on the home page being open.
 */
export const AirportTrafficAccountant = () => {
  const { response } = useConnectionData()
  const { proxyView } = useProxiesData()
  const { groups } = useAirportTrafficState()

  useEffect(() => {
    setAirportTrafficNames(
      proxyView ? expandAirportNames(proxyView, groups) : null,
    )
  }, [proxyView, groups])

  useEffect(() => {
    ingestAirportTraffic(
      response.data.activeConnections,
      response.data.closedConnections,
    )
  }, [response.data])

  return null
}

const formatBytes = (bytes: number) => {
  const [value, unit] = parseTraffic(bytes)
  return `${value} ${unit}`
}

export const AirportTrafficCard = () => {
  const { t } = useTranslation()
  const traffic = useAirportTrafficState()
  const { proxyView } = useProxiesData()

  const [groupDialogOpen, setGroupDialogOpen] = useState(false)
  const [draftGroups, setDraftGroups] = useState<string[]>([])
  const [resetDialogOpen, setResetDialogOpen] = useState(false)

  const todayKey = airportTrafficDayKey()
  const today = traffic.days[todayKey] ?? { up: 0, down: 0 }
  // Past days are already recorded per date; only the display was missing.
  const history = Object.entries(traffic.days)
    .filter(([key]) => key !== todayKey)
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .slice(0, 7)
  const groupNames = proxyView?.groups.map((group) => group.name) ?? []

  const openGroupDialog = () => {
    setDraftGroups(traffic.groups)
    setGroupDialogOpen(true)
  }

  const toggleDraftGroup = (name: string, checked: boolean) => {
    setDraftGroups((prev) =>
      checked ? [...prev, name] : prev.filter((g) => g !== name),
    )
  }

  const saveGroups = () => {
    setAirportTrafficGroups(draftGroups)
    setGroupDialogOpen(false)
  }

  const handleReset = () => {
    resetAirportTraffic()
    setResetDialogOpen(false)
  }

  const renderRow = (
    label: string,
    up: number,
    down: number,
  ) => (
    <Box
      sx={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'baseline',
        py: 0.25,
      }}
    >
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
        ↑ {formatBytes(up)} · ↓ {formatBytes(down)} · Σ{' '}
        {formatBytes(up + down)}
      </Typography>
    </Box>
  )

  return (
    <EnhancedCard
      title={t('home.components.airportTraffic.title')}
      icon={<FlightRounded />}
      iconColor="primary"
    >
      {traffic.groups.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {t('home.components.airportTraffic.noGroups')}
        </Typography>
      ) : (
        <>
          {renderRow(
            t('home.components.airportTraffic.today'),
            today.up,
            today.down,
          )}
          {renderRow(
            t('home.components.airportTraffic.total'),
            traffic.totalUp,
            traffic.totalDown,
          )}
          {history.length > 0 && (
            <>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: 'block', mt: 0.5 }}
              >
                {t('home.components.airportTraffic.history')}
              </Typography>
              {history.map(([key, day]) => (
                <Fragment key={key}>
                  {renderRow(key, day.up, day.down)}
                </Fragment>
              ))}
            </>
          )}
          <Typography variant="caption" color="text.secondary">
            {t('home.components.airportTraffic.selectedCount', {
              count: traffic.groups.length,
            })}
          </Typography>
        </>
      )}

      <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
        <Button size="small" variant="outlined" onClick={openGroupDialog}>
          {t('home.components.airportTraffic.selectGroups')}
        </Button>
        <Button
          size="small"
          color="inherit"
          onClick={() => setResetDialogOpen(true)}
        >
          {t('home.components.airportTraffic.reset')}
        </Button>
      </Box>

      <Dialog
        open={groupDialogOpen}
        onClose={() => setGroupDialogOpen(false)}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle>
          {t('home.components.airportTraffic.dialogTitle')}
        </DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {t('home.components.airportTraffic.dialogHint')}
          </Typography>
          <FormGroup>
            {groupNames.map((name) => (
              <FormControlLabel
                key={name}
                control={
                  <Checkbox
                    checked={draftGroups.includes(name)}
                    onChange={(_, checked) => toggleDraftGroup(name, checked)}
                  />
                }
                label={name}
              />
            ))}
          </FormGroup>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setGroupDialogOpen(false)}>
            {t('home.components.airportTraffic.cancel')}
          </Button>
          <Button variant="contained" onClick={saveGroups}>
            {t('home.components.airportTraffic.save')}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={resetDialogOpen}
        onClose={() => setResetDialogOpen(false)}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle>
          {t('home.components.airportTraffic.resetConfirmTitle')}
        </DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary">
            {t('home.components.airportTraffic.resetConfirmBody')}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setResetDialogOpen(false)}>
            {t('home.components.airportTraffic.cancel')}
          </Button>
          <Button color="error" variant="contained" onClick={handleReset}>
            {t('home.components.airportTraffic.confirm')}
          </Button>
        </DialogActions>
      </Dialog>
    </EnhancedCard>
  )
}
